"""Optional extensions: the app without them and with one."""

import shutil
import types

import pytest
from fastapi.testclient import TestClient
from isola_aux import extensions, processing
from isola_aux.api import create_app
from isola_aux.progress import Progress
from isola_aux.song import read_meta


@pytest.fixture
def without_extensions(monkeypatch):
    monkeypatch.setattr(extensions, "link", lambda: None)


def _fake_link(wav_file, calls: list):
    """A link extension that "downloads" a local file and adds one API route."""

    def download(url, paths, progress):
        calls.append(url)
        work = paths.temp / "fake-link"
        work.mkdir(parents=True, exist_ok=True)
        file = work / "audio.wav"
        shutil.copyfile(wav_file, file)
        info = {"title": "Dal link", "artist": "Qualcuno", "source": {"type": "link", "url": url}}
        return file, info

    def setup(app):
        app.add_api_route("/api/ext/prova", lambda: {"ok": True}, methods=["GET"])

    return types.SimpleNamespace(
        is_link=lambda text: text.startswith("https://"), download=download, setup=setup
    )


def test_public_version_imports_only_files(paths, without_extensions):
    assert extensions.features() == {"link": False}
    with pytest.raises(ValueError, match="solo file dal computer"):
        processing.process_source("https://www.example.com/v", paths, Progress(), separate=False)
    with TestClient(create_app(paths)) as client:
        assert client.get("/api/health").json()["features"] == {"link": False}


def test_an_extension_adds_the_link_import(paths, wav_file, monkeypatch):
    calls: list[str] = []
    fake = _fake_link(wav_file, calls)
    monkeypatch.setattr(extensions, "link", lambda: fake)
    assert extensions.features() == {"link": True}
    song_id = processing.process_source(
        "https://www.example.com/v", paths, Progress(), separate=False
    )
    assert calls == ["https://www.example.com/v"]
    meta = read_meta(paths.song(song_id))
    assert (meta["title"], meta["artist"]) == ("Dal link", "Qualcuno")
    assert not (paths.temp / "fake-link").exists()  # the download is removed after import
    with TestClient(create_app(paths)) as client:
        assert client.get("/api/health").json()["features"] == {"link": True}
        assert client.get("/api/ext/prova").json() == {"ok": True}


def test_a_broken_extension_is_skipped(monkeypatch):
    extensions._load.cache_clear()
    try:
        monkeypatch.setitem(__import__("sys").modules, "isola_rotta", None)
        assert extensions._load("isola_rotta") is None
    finally:
        extensions._load.cache_clear()
