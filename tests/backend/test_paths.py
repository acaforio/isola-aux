import json

import pytest
from isola_aux import paths


def _clear(monkeypatch):
    for var in (
        "ISOLA_DATA_DIR",
        "ISOLA_LOG_DIR",
        "ISOLA_TEMP_DIR",
        "ISOLA_EXPORT_DIR",
        "ISOLA_SETTINGS",
        "ISOLA_CACHE_DIR",
    ):
        monkeypatch.delenv(var, raising=False)


def test_defaults_stay_inside_project_root(monkeypatch):
    _clear(monkeypatch)
    p = paths.get_paths()
    for location in (p.data, p.logs, p.temp, p.exports, p.cache, p.models):
        assert paths.PROJECT_ROOT in location.parents


def test_env_overrides(monkeypatch, tmp_path):
    _clear(monkeypatch)
    monkeypatch.setenv("ISOLA_DATA_DIR", str(tmp_path / "lib"))
    p = paths.get_paths()
    assert p.data == (tmp_path / "lib").resolve()
    assert p.exports == (tmp_path / "lib" / "export").resolve()


def test_settings_file_used_by_installed_app(monkeypatch, tmp_path):
    _clear(monkeypatch)
    settings = tmp_path / "settings.json"
    settings.write_text(json.dumps({"paths": {"data": str(tmp_path / "Brani")}}), encoding="utf-8")
    monkeypatch.setenv("ISOLA_SETTINGS", str(settings))
    assert paths.get_paths().data == (tmp_path / "Brani").resolve()


@pytest.mark.parametrize("bad", ["", "..", "a/b", "a\\b", "c:x"])
def test_song_id_cannot_escape_library(bad):
    with pytest.raises(ValueError):
        paths.get_paths().song(bad)
