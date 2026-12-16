"""Step 1: import a local audio/video file into a new song folder."""

from __future__ import annotations

import logging
import shutil
from pathlib import Path
from typing import Any

import soundfile as sf

from .. import disk, ffmpeg
from ..paths import Paths
from ..progress import Progress
from ..song import new_meta, new_song_id, title_from_filename, write_meta

log = logging.getLogger(__name__)

AUDIO_EXT = {".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg", ".opus", ".wma", ".aif", ".aiff"}
VIDEO_EXT = {".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".wmv"}


class ImportError_(ValueError):
    """User-facing import error (message in Italian)."""


def check_space(duration_s: float, paths: Paths) -> None:
    """Refuses the import when the library disk cannot hold the song (original + stems)
    plus the safety margin: better a clear message now than a full disk halfway."""
    need = disk.song_bytes(duration_s) + disk.SPACE_MARGIN
    free = disk.free_bytes(paths.songs)
    if free < need:
        raise ImportError_(
            f"Spazio insufficiente nella cartella dei brani: per questo brano servono circa "
            f"{disk.mb(need)}, liberi {disk.mb(free)}. Libera spazio sul disco o sposta la "
            "libreria in Impostazioni → Cartelle."
        )


def import_file(
    src: Path,
    paths: Paths,
    progress: Progress | None = None,
    source: dict[str, Any] | None = None,
    title: str | None = None,
    artist: str | None = None,
) -> str:
    """Decode ``src`` to ``original.flac`` in a new song folder. Returns the song id."""
    progress = progress or Progress()
    src = Path(src).expanduser().resolve()
    if not src.is_file():
        raise ImportError_(f"File non trovato: {src}")
    ext = src.suffix.lower()
    if ext not in AUDIO_EXT | VIDEO_EXT:
        raise ImportError_(f"Formato non supportato: {ext or 'senza estensione'}")

    info = ffmpeg.probe(src)
    if not info["has_audio"]:
        raise ImportError_("Il file non contiene una traccia audio")
    check_space(info["duration"], paths)

    tags = info["tags"]
    guess_title, guess_artist = title_from_filename(src)
    title = title or tags.get("title") or guess_title
    artist = artist or tags.get("artist") or tags.get("album_artist") or guess_artist

    song_id = new_song_id(f"{artist} {title}" if artist else title)
    folder = paths.song(song_id)
    folder.mkdir(parents=True, exist_ok=False)
    meta = new_meta(
        song_id,
        title,
        artist,
        source or {"type": "video" if ext in VIDEO_EXT else "file", "path": str(src)},
    )
    meta["status"] = "in_importazione"
    write_meta(folder, meta)

    try:
        progress.update(0.1)
        audio = ffmpeg.decode(src)
        progress.update(0.7)
        sf.write(folder / "original.flac", audio, ffmpeg.SAMPLE_RATE, subtype="PCM_16")
        meta["duration"] = round(audio.shape[0] / ffmpeg.SAMPLE_RATE, 3)
        meta["has_cover"] = info["has_cover"] and ffmpeg.extract_cover(src, folder / "cover.jpg")
        meta["status"] = "importato"
        write_meta(folder, meta)
        progress.update(1.0)
    except BaseException:
        shutil.rmtree(folder, ignore_errors=True)
        raise
    log.info("importato %s -> %s (%.1fs)", src, song_id, meta["duration"])
    return song_id
