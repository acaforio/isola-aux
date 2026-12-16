"""User playlists (``Paths.library_file``) and per-song operations on the library.

Songs live in their own folders (``brani/<id>/meta.json``); this file only groups them.
A song can be in any number of playlists, and a new song is in none (the "root").
Deleting a playlist never deletes its songs.

Schema v1::

    {
      "schema_version": 1,
      "playlists": [
        {"id": "a1b2c3d4", "name": "Da studiare", "created": "2026-12-10T...",
         "songs": ["marea-di-prova-onda-lunga-75acdf", ...],
         "player": {                       # optional (Phase 8): "riproduci playlist"
           "mixer": {"master": 0.8, "tracks": {"vocals": {...}, "click": {...}}},
           "lyrics": true, "shuffle": false, "repeat": "no", "semitones": 0
         }}
      ]
    }

``player`` holds the settings of the playlist playback: they apply to every song of the
playlist and never touch the songs' own ``project.json``. It is an optional field, added
when first saved: not a format change.
"""

from __future__ import annotations

import json
import shutil
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from .project import clean_mixer
from .song import now_iso, replace_file

SCHEMA_VERSION = 1
MAX_NAME = 60
REPEAT_MODES = ("no", "tutta", "brano")
MAX_SEMITONES = 12

_lock = threading.Lock()


class LibraryError(ValueError):
    """User-facing error (message in Italian)."""


def empty() -> dict[str, Any]:
    return {"schema_version": SCHEMA_VERSION, "playlists": []}


def migrate(data: dict[str, Any]) -> dict[str, Any]:
    """Bring older files up to SCHEMA_VERSION (v1 is the first)."""
    version = data.get("schema_version", 0)
    if version > SCHEMA_VERSION:
        raise ValueError(f"libreria.json da una versione futura dell'app ({version})")
    data.setdefault("playlists", [])
    for p in data["playlists"]:
        p.setdefault("songs", [])
    data["schema_version"] = SCHEMA_VERSION
    return data


def read_library(file: Path) -> dict[str, Any]:
    if not file.is_file():
        return empty()
    return migrate(json.loads(file.read_text(encoding="utf-8")))


def _write(file: Path, data: dict[str, Any]) -> None:
    file.parent.mkdir(parents=True, exist_ok=True)
    tmp = file.with_name(file.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    replace_file(tmp, file)


def _clean_name(name: str) -> str:
    name = " ".join(name.split())
    if not name:
        raise LibraryError("il nome della playlist è vuoto")
    return name[:MAX_NAME]


def _find(data: dict[str, Any], playlist_id: str) -> dict[str, Any]:
    for p in data["playlists"]:
        if p["id"] == playlist_id:
            return p
    raise KeyError(playlist_id)


def _edit(file: Path, change) -> dict[str, Any]:
    """Read, change and write the file under one lock. Returns the whole library."""
    with _lock:
        data = read_library(file)
        change(data)
        _write(file, data)
        return data


def create_playlist(file: Path, name: str) -> dict[str, Any]:
    clean = _clean_name(name)
    playlist = {"id": uuid.uuid4().hex[:8], "name": clean, "created": now_iso(), "songs": []}

    def change(data):
        if any(p["name"].casefold() == clean.casefold() for p in data["playlists"]):
            raise LibraryError(f"esiste già una playlist «{clean}»")
        data["playlists"].append(playlist)

    _edit(file, change)
    return playlist


def rename_playlist(file: Path, playlist_id: str, name: str) -> dict[str, Any]:
    clean = _clean_name(name)
    out: dict[str, Any] = {}

    def change(data):
        p = _find(data, playlist_id)
        if any(
            q["name"].casefold() == clean.casefold() and q["id"] != playlist_id
            for q in data["playlists"]
        ):
            raise LibraryError(f"esiste già una playlist «{clean}»")
        p["name"] = clean
        out.update(p)

    _edit(file, change)
    return out


def delete_playlist(file: Path, playlist_id: str) -> None:
    def change(data):
        _find(data, playlist_id)
        data["playlists"] = [p for p in data["playlists"] if p["id"] != playlist_id]

    _edit(file, change)


def set_membership(file: Path, playlist_id: str, song_id: str, member: bool) -> dict[str, Any]:
    """Add the song to the playlist (``member``) or take it out. Idempotent."""
    out: dict[str, Any] = {}

    def change(data):
        p = _find(data, playlist_id)
        if member and song_id not in p["songs"]:
            p["songs"].append(song_id)
        if not member:
            p["songs"] = [s for s in p["songs"] if s != song_id]
        out.update(p)

    _edit(file, change)
    return out


def clean_player(settings: dict[str, Any]) -> dict[str, Any]:
    """Playlist playback settings with known keys and values in range."""
    repeat = settings.get("repeat")
    try:
        semitones = int(settings.get("semitones") or 0)
    except (TypeError, ValueError):
        semitones = 0
    return {
        "mixer": clean_mixer(settings.get("mixer") or {}),
        "lyrics": bool(settings.get("lyrics", True)),
        "shuffle": bool(settings.get("shuffle", False)),
        "repeat": repeat if repeat in REPEAT_MODES else "no",
        "semitones": max(-MAX_SEMITONES, min(MAX_SEMITONES, semitones)),
    }


def set_player(file: Path, playlist_id: str, settings: dict[str, Any]) -> dict[str, Any]:
    """Save the playback settings of a playlist. Returns the playlist."""
    out: dict[str, Any] = {}

    def change(data):
        p = _find(data, playlist_id)
        p["player"] = clean_player(settings)
        out.update(p)

    _edit(file, change)
    return out


def forget_song(file: Path, song_id: str) -> None:
    """Take a deleted song out of every playlist."""

    def change(data):
        for p in data["playlists"]:
            p["songs"] = [s for s in p["songs"] if s != song_id]

    _edit(file, change)


def remove_folder(folder: Path, attempts: int = 10) -> None:
    """Delete a song folder. On Windows a file can be briefly held open (an antivirus,
    a response still streaming): retry for a moment before giving up."""
    for i in range(attempts):
        try:
            shutil.rmtree(folder)
            return
        except FileNotFoundError:
            return
        except OSError:
            if i == attempts - 1:
                raise
            time.sleep(0.2)


# Files rebuilt when a song is regenerated; original.flac, cover and meta stay.
COMPUTED_FILES = ("analysis.json", "peaks.json")
COMPUTED_META = ("bpm", "key")


def clear_analysis(folder: Path, meta: dict[str, Any]) -> dict[str, Any]:
    """Forget every analysis of the song (beats, chords, key, lyrics and the user's
    corrections). Returns the cleaned meta (not written)."""
    (folder / "analysis.json").unlink(missing_ok=True)
    for key in COMPUTED_META:
        meta.pop(key, None)
    for key in ("beats", "chords", "key", "lyrics"):
        meta.get("models", {}).pop(key, None)
    return meta
