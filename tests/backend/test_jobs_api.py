import threading
import time

import pytest
from fastapi.testclient import TestClient
from isola_aux.api import create_app
from isola_aux.jobs import JobManager
from isola_aux.pipeline import importa


def fake_runner(source, paths, progress, on_song):
    if source == "errore":
        raise ValueError("qualcosa e' andato storto")
    if source == "lento":
        for i in range(200):
            progress.update(i / 200)
            time.sleep(0.01)
    song_id = importa.import_file(source, paths, progress)
    on_song(song_id)
    progress.update(1.0)
    return song_id


def test_job_completes_and_links_song(paths, wav_file):
    m = JobManager(paths, fake_runner)
    job = m.submit(str(wav_file))
    m.wait_idle(30)
    assert job.state == "completato" and job.song_id and job.progress == 1.0
    m.shutdown()


def test_job_error_is_reported(paths):
    m = JobManager(paths, fake_runner)
    job = m.submit("errore")
    m.wait_idle(10)
    assert job.state == "errore" and "storto" in job.error
    m.shutdown()


def test_cancel_running_and_queued_jobs(paths):
    m = JobManager(paths, fake_runner)
    running = m.submit("lento")
    queued = m.submit("lento")
    while running.state != "in_corso":
        time.sleep(0.01)
    assert m.cancel(queued.id) and m.cancel(running.id)
    m.wait_idle(10)
    assert running.state == "annullato" and queued.state == "annullato"
    assert not m.cancel(running.id)
    m.shutdown()


def test_jobs_run_one_at_a_time(paths, wav_file):
    active, peak = [0], [0]
    lock = threading.Lock()

    def runner(source, p, progress, on_song):
        with lock:
            active[0] += 1
            peak[0] = max(peak[0], active[0])
        time.sleep(0.05)
        with lock:
            active[0] -= 1
        return "x"

    m = JobManager(paths, runner)
    for _ in range(4):
        m.submit("a")
    m.wait_idle(10)
    assert peak[0] == 1
    m.shutdown()


@pytest.fixture
def client(paths):
    with TestClient(create_app(paths, fake_runner)) as c:
        yield c


def test_api_import_flow(client, wav_file):
    assert client.get("/api/health").json()["ok"]
    job = client.post("/api/import", json={"source": str(wav_file)}).json()
    client.app.state.jobs.wait_idle(30)
    done = client.get(f"/api/jobs/{job['id']}").json()
    assert done["state"] == "completato"
    songs = client.get("/api/songs").json()
    assert [s["id"] for s in songs] == [done["song_id"]]
    r = client.get(f"/api/songs/{done['song_id']}/files/original.flac")
    assert r.status_code == 200 and len(r.content) > 1000


def test_api_rejects_unsafe_requests(client):
    assert client.post("/api/import", json={"source": "  "}).status_code == 400
    assert client.get("/api/songs/..%5Cdata/files/original.flac").status_code in (400, 404)
    assert client.get("/api/songs/nope/files/../../pyproject.toml").status_code == 404
    assert client.get("/api/songs/nope").status_code == 404
    assert client.get("/api/jobs/zzz").status_code == 404


def test_models_api_downloads_the_missing_ones(client, paths, tmp_path, monkeypatch):
    from isola_aux import models

    monkeypatch.setenv("TORCH_HOME", str(paths.cache / "torch"))
    src = tmp_path / "server" / "m.th"
    src.parent.mkdir(parents=True)
    src.write_bytes(b"z" * 5000)
    fake = models.Model(
        "separazione", "di prova", (models.ModelFile(src.as_uri(), "m.th", 5000),), "torch_hub"
    )
    monkeypatch.setattr(models, "MODELS", {"separazione": fake})

    st = client.get("/api/models").json()
    assert st["models"] == [
        {"key": "separazione", "label": "di prova", "size": 5000, "present": False}
    ]
    assert st["missing_bytes"] == 5000 and st["free_bytes"] > 0 and st["job"] is None

    job = client.post("/api/models/download").json()
    assert job["kind"] == "modelli" and job["song_id"] is None
    client.app.state.jobs.wait_idle(10)
    assert client.get(f"/api/jobs/{job['id']}").json()["state"] == "completato"
    st = client.get("/api/models").json()
    assert st["models"][0]["present"] and st["missing_bytes"] == 0
    # nothing left to download
    assert client.post("/api/models/download").status_code == 409


def test_models_download_returns_the_running_job(client, paths, monkeypatch):
    from isola_aux import api, models

    started, release = threading.Event(), threading.Event()

    def slow(_s, _p, progress, _o):
        started.set()
        release.wait(5)
        return {}

    monkeypatch.setattr(api, "_models_runner", slow)
    monkeypatch.setattr(models, "missing", lambda _p=None: ["x"])
    first = client.post("/api/models/download").json()
    started.wait(5)
    again = client.post("/api/models/download").json()
    assert again["id"] == first["id"]
    assert client.get("/api/models").json()["job"]["id"] == first["id"]
    release.set()
    client.app.state.jobs.wait_idle(10)
