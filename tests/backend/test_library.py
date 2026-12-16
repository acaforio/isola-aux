"""Phase 7: playlists, song deletion, regeneration and the per-song mixer."""

import json
import time

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient
from isola_aux import library as lib
from isola_aux import processing
from isola_aux import project as proj
from isola_aux.analysis import write_sections
from isola_aux.api import create_app
from isola_aux.pipeline import importa
from isola_aux.progress import Cancelled, Progress
from isola_aux.song import STEMS, read_meta, write_meta


# ---------------------------------------------------------------- playlists (module)
def test_playlists_create_rename_delete(paths):
    f = paths.library_file
    assert lib.read_library(f) == {"schema_version": 1, "playlists": []}
    rock = lib.create_playlist(f, "  Rock   anni 90 ")
    assert rock["name"] == "Rock anni 90" and rock["songs"] == []
    with pytest.raises(lib.LibraryError):
        lib.create_playlist(f, "rock ANNI 90")  # same name, any case
    with pytest.raises(lib.LibraryError):
        lib.create_playlist(f, "   ")
    lib.create_playlist(f, "Da studiare")
    assert lib.rename_playlist(f, rock["id"], "Grunge")["name"] == "Grunge"
    with pytest.raises(lib.LibraryError):
        lib.rename_playlist(f, rock["id"], "da studiare")
    lib.rename_playlist(f, rock["id"], "grunge")  # its own name in another case is fine
    with pytest.raises(KeyError):
        lib.rename_playlist(f, "nope", "x")
    lib.delete_playlist(f, rock["id"])
    assert [p["name"] for p in lib.read_library(f)["playlists"]] == ["Da studiare"]
    saved = json.loads(f.read_text(encoding="utf-8"))
    assert saved["schema_version"] == lib.SCHEMA_VERSION


def test_song_in_many_playlists_and_forgotten(paths):
    f = paths.library_file
    a = lib.create_playlist(f, "A")["id"]
    b = lib.create_playlist(f, "B")["id"]
    lib.set_membership(f, a, "s1", True)
    lib.set_membership(f, a, "s1", True)  # idempotent
    lib.set_membership(f, b, "s1", True)
    lib.set_membership(f, b, "s2", True)
    assert [p["songs"] for p in lib.read_library(f)["playlists"]] == [["s1"], ["s1", "s2"]]
    lib.set_membership(f, a, "s1", False)
    lib.forget_song(f, "s2")
    assert [p["songs"] for p in lib.read_library(f)["playlists"]] == [[], ["s1"]]


def test_library_from_a_future_version_is_refused(paths):
    paths.library_file.write_text('{"schema_version": 99, "playlists": []}', encoding="utf-8")
    with pytest.raises(ValueError):
        lib.read_library(paths.library_file)


def test_library_migration_from_unversioned_file(paths):
    paths.library_file.write_text(
        '{"playlists": [{"id": "x", "name": "Vecchia"}]}', encoding="utf-8"
    )
    data = lib.read_library(paths.library_file)
    assert data["schema_version"] == 1 and data["playlists"][0]["songs"] == []


# ---------------------------------------------------------------- project.json (mixer)
def test_mixer_saved_cleaned_and_read(tmp_path):
    assert proj.read_project(tmp_path)["mixer"] is None
    proj.save_mixer(
        tmp_path,
        {
            "master": 1.7,
            "tracks": {
                "vocals": {"fader": 0.2, "pan": -3, "muted": True, "solo": False},
                "click": {"fader": "x"},
                "theremin": {"fader": 0.5},
            },
        },
    )
    data = proj.read_project(tmp_path)
    assert data["schema_version"] == proj.SCHEMA_VERSION
    assert data["mixer"]["master"] == 1.0
    assert data["mixer"]["tracks"] == {
        "vocals": {"fader": 0.2, "pan": -1.0, "muted": True, "solo": False},
        "click": {"fader": 0.8, "pan": 0.0, "muted": False, "solo": False},
    }


def test_project_damaged_or_future(tmp_path):
    (tmp_path / "project.json").write_text("{rotto", encoding="utf-8")
    assert proj.read_project(tmp_path)["mixer"] is None
    (tmp_path / "project.json").write_text('{"schema_version": 5}', encoding="utf-8")
    with pytest.raises(ValueError):
        proj.read_project(tmp_path)


# ---------------------------------------------------------------- regenerate (pipeline)
def _separated_song(paths, wav_file) -> str:
    """A song with fake stems, an analysis with user corrections and bpm/key in meta."""
    song_id = importa.import_file(wav_file, paths)
    folder = paths.song(song_id)
    audio, sr = sf.read(folder / "original.flac", dtype="float32")
    (folder / "stems").mkdir()
    for s in STEMS:
        sf.write(folder / "stems" / f"{s}.flac", audio * 0.2, sr, subtype="PCM_16")
    meta = read_meta(folder)
    meta.update(stems=list(STEMS), status="pronto", bpm=120.0, key="C")
    meta["models"].update(separation="vecchio", beats="b", chords="c")
    write_meta(folder, meta)
    write_sections(
        folder,
        {
            "beats": ({"times": [0.5, 1.0], "downbeats": [0.5], "bpm": 120}, "b"),
            "chords": ({"segments": [], "method": "testo", "edited": True}, "c"),
            "lyrics": ({"lines": [{"start": 1, "end": 2, "text": "la"}]}, "l"),
        },
    )
    return song_id


def test_previous_analysis_gives_the_defaults(paths, wav_file):
    folder = paths.song(_separated_song(paths, wav_file))
    prev = processing.previous_analysis(folder)
    # a pasted chord sheet ("testo") is redone with the default recognition
    assert prev == {
        "beats": True,
        "chords": True,
        "lyrics": True,
        "method": processing.chords.DEFAULT_METHOD,
    }


def test_regenerate_redoes_stems_and_drops_the_analysis(paths, wav_file, monkeypatch):
    folder = paths.song(_separated_song(paths, wav_file))
    calls = []

    def fake_separate(f, progress):
        calls.append("separa")
        meta = read_meta(f)
        meta["models"]["separation"] = "nuovo"
        meta["status"] = "separato"
        write_meta(f, meta)

    monkeypatch.setattr(processing.separa, "separate_song", fake_separate)
    monkeypatch.setattr(processing, "analyze", lambda *a, **k: calls.append(("analisi", k)) or {})
    values = []
    done = processing.regenerate(folder, paths, Progress(lambda v, s: values.append(v)), False)
    assert calls == ["separa"] and done["beats"]
    meta = read_meta(folder)
    assert meta["status"] == "pronto" and meta["models"] == {"separation": "nuovo"}
    assert "bpm" not in meta and "key" not in meta
    assert not (folder / "analysis.json").exists()
    assert (folder / "peaks.json").is_file() and values[-1] == 1.0
    assert all(b >= a for a, b in zip(values, values[1:], strict=False))

    processing.regenerate(folder, paths, Progress(), True, method="librosa")
    assert calls[-1] == ("analisi", {"method": "librosa"})


def test_cancelled_regeneration_leaves_the_song_as_it_was(paths, wav_file, monkeypatch):
    folder = paths.song(_separated_song(paths, wav_file))
    before = (folder / "stems" / "vocals.flac").read_bytes()

    def cancelled(f, progress):
        raise Cancelled()

    monkeypatch.setattr(processing.separa, "separate_song", cancelled)
    with pytest.raises(Cancelled):
        processing.regenerate(folder, paths, Progress())
    assert (folder / "analysis.json").is_file()
    assert read_meta(folder)["bpm"] == 120.0
    assert (folder / "stems" / "vocals.flac").read_bytes() == before


def test_regenerate_needs_the_original(paths, wav_file):
    folder = paths.song(_separated_song(paths, wav_file))
    (folder / "original.flac").unlink()
    with pytest.raises(FileNotFoundError):
        processing.regenerate(folder, paths, Progress())


# ---------------------------------------------------------------- API
def _import_runner(source, p, progress, on_song):
    song_id = importa.import_file(source, p, progress)
    on_song(song_id)
    return song_id


def _slow_runner(song_id, req):
    def run(_source, p, progress, _on_song):
        for i in range(1000):
            progress.update(i / 1000)
            time.sleep(0.01)
        return song_id

    return run


@pytest.fixture
def client(paths):
    with TestClient(create_app(paths, _import_runner, regenerate_runner=_slow_runner)) as c:
        yield c


def _add_song(client, wav_file) -> str:
    job = client.post("/api/import", json={"source": str(wav_file)}).json()
    client.app.state.jobs.wait_idle(30)
    return client.get(f"/api/jobs/{job['id']}").json()["song_id"]


def test_api_playlists(client, wav_file):
    song = _add_song(client, wav_file)
    # a new song is in no playlist (the root)
    assert client.get("/api/library").json()["playlists"] == []
    a = client.post("/api/playlists", json={"name": "Grunge"}).json()
    b = client.post("/api/playlists", json={"name": "Da studiare"}).json()
    assert client.post("/api/playlists", json={"name": "grunge"}).status_code == 400
    assert client.put(f"/api/playlists/{a['id']}/songs/{song}").json()["songs"] == [song]
    client.put(f"/api/playlists/{b['id']}/songs/{song}")
    assert client.put(f"/api/playlists/{a['id']}/songs/nope").status_code == 404
    assert client.put(f"/api/playlists/zzz/songs/{song}").status_code == 404
    r = client.patch(f"/api/playlists/{a['id']}", json={"name": "Anni 90"})
    assert r.json()["name"] == "Anni 90"
    # deleting a playlist keeps its songs
    assert client.delete(f"/api/playlists/{a['id']}").status_code == 200
    assert [s["id"] for s in client.get("/api/songs").json()] == [song]
    lists = client.get("/api/library").json()["playlists"]
    assert [(p["name"], p["songs"]) for p in lists] == [("Da studiare", [song])]
    client.delete(f"/api/playlists/{b['id']}/songs/{song}")
    assert client.get("/api/library").json()["playlists"][0]["songs"] == []


def test_api_delete_song(client, paths, wav_file):
    song = _add_song(client, wav_file)
    keep = _add_song(client, wav_file)
    pl = client.post("/api/playlists", json={"name": "P"}).json()
    client.put(f"/api/playlists/{pl['id']}/songs/{song}")
    client.put(f"/api/playlists/{pl['id']}/songs/{keep}")
    assert client.delete(f"/api/songs/{song}").json() == {"ok": True}
    assert not paths.song(song).exists() and paths.song(keep).is_dir()
    assert [s["id"] for s in client.get("/api/songs").json()] == [keep]
    assert client.get("/api/library").json()["playlists"][0]["songs"] == [keep]
    assert client.delete(f"/api/songs/{song}").status_code == 404
    assert client.delete("/api/songs/..").status_code in (400, 404)


def test_api_delete_cancels_the_running_job(client, paths, wav_file):
    song = _add_song(client, wav_file)
    job = client.post(f"/api/songs/{song}/regenerate", json={}).json()
    while client.get(f"/api/jobs/{job['id']}").json()["state"] != "in_corso":
        time.sleep(0.01)
    assert client.delete(f"/api/songs/{song}").status_code == 200
    assert client.get(f"/api/jobs/{job['id']}").json()["state"] == "annullato"
    assert not paths.song(song).exists()


def test_api_regenerate(client, wav_file):
    song = _add_song(client, wav_file)
    job = client.post(f"/api/songs/{song}/regenerate", json={"lyrics": True}).json()
    assert job["kind"] == "rigenera" and job["song_id"] == song
    # asked again while it runs: the same job
    assert client.post(f"/api/songs/{song}/regenerate", json={}).json()["id"] == job["id"]
    client.post(f"/api/jobs/{job['id']}/cancel")
    client.app.state.jobs.wait_idle(10)
    assert client.post("/api/songs/nope/regenerate", json={}).status_code == 404


def test_api_mixer(client, wav_file):
    song = _add_song(client, wav_file)
    assert client.get(f"/api/songs/{song}/project").json()["mixer"] is None
    mixer = {"master": 0.5, "tracks": {"drums": {"fader": 0, "pan": 0.3, "muted": True}}}
    assert client.put(f"/api/songs/{song}/project/mixer", json=mixer).status_code == 200
    got = client.get(f"/api/songs/{song}/project").json()["mixer"]
    assert got["master"] == 0.5 and got["tracks"]["drums"]["muted"] is True
    assert np.isclose(got["tracks"]["drums"]["pan"], 0.3)


# ---------------------------------------------------------------- playlist playback (Phase 8)
def test_player_settings_cleaned_and_saved(paths):
    f = paths.library_file
    pid = lib.create_playlist(f, "Live")["id"]
    got = lib.set_player(
        f,
        pid,
        {
            "mixer": {"master": 0.7, "tracks": {"vocals": {"fader": 0.5, "muted": True}}},
            "lyrics": False,
            "shuffle": True,
            "repeat": "sempre",
            "semitones": 30,
        },
    )
    assert got["player"]["repeat"] == "no" and got["player"]["semitones"] == 12
    saved = lib.read_library(f)["playlists"][0]["player"]
    assert saved["lyrics"] is False and saved["shuffle"] is True
    assert saved["mixer"]["tracks"]["vocals"]["muted"] is True
    assert lib.clean_player({})["lyrics"] is True  # defaults
    with pytest.raises(KeyError):
        lib.set_player(f, "nope", {})


def test_api_player_settings(client):
    pl = client.post("/api/playlists", json={"name": "Prove"}).json()
    body = {
        "mixer": {"master": 0.8, "tracks": {"drums": {"fader": 0.8, "pan": 0, "muted": True}}},
        "repeat": "brano",
        "semitones": -2,
    }
    r = client.put(f"/api/playlists/{pl['id']}/player", json=body)
    assert r.status_code == 200 and r.json()["player"]["semitones"] == -2
    player = client.get("/api/library").json()["playlists"][0]["player"]
    assert player["repeat"] == "brano" and player["mixer"]["tracks"]["drums"]["muted"]
    assert client.put("/api/playlists/zzz/player", json=body).status_code == 404
