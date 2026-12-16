"""Song folder layout and metadata (meta.json) with schema versioning.

Folder ``<library>/brani/<id>/``:
    meta.json       metadata + processing state (this module)
    original.flac   imported audio, 44.1 kHz stereo
    cover.jpg       optional cover art
    stems/*.flac    separated stems (vocals, drums, bass, guitar, other)
    peaks.json      waveform overview for the UI
    job.log         processing log
"""

from __future__ import annotations

import json
import os
import re
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 1
STEMS = ("vocals", "drums", "bass", "guitar", "other")
STEM_LABELS_IT = {
    "vocals": "Voce",
    "drums": "Batteria",
    "bass": "Basso",
    "guitar": "Chitarra",
    "other": "Altro",
}


def new_song_id(title: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:40] or "brano"
    return f"{slug}-{uuid.uuid4().hex[:6]}"


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def new_meta(song_id: str, title: str, artist: str, source: dict[str, Any]) -> dict[str, Any]:
    return {
        "schema_version": SCHEMA_VERSION,
        "id": song_id,
        "title": title,
        "artist": artist,
        "duration": 0.0,
        "source": source,
        "created": now_iso(),
        "status": "importato",
        "stems": [],
        "models": {},
        "has_cover": False,
    }


def replace_file(tmp: Path, target: Path, attempts: int = 20) -> None:
    """os.replace that survives Windows holding the target open for a moment (antivirus,
    search indexer: "Accesso negato" right after a write)."""
    for i in range(attempts):
        try:
            os.replace(tmp, target)
            return
        except PermissionError:
            if i == attempts - 1:
                raise
            time.sleep(0.05)


def write_meta(folder: Path, meta: dict[str, Any]) -> None:
    """Atomic write: never leaves a half-written meta.json behind."""
    folder.mkdir(parents=True, exist_ok=True)
    tmp = folder / "meta.json.tmp"
    tmp.write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    replace_file(tmp, folder / "meta.json")


def read_meta(folder: Path) -> dict[str, Any]:
    meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
    return migrate(meta)


def migrate(meta: dict[str, Any]) -> dict[str, Any]:
    """Bring older meta.json files up to SCHEMA_VERSION (no-op for now)."""
    version = meta.get("schema_version", 0)
    if version > SCHEMA_VERSION:
        raise ValueError(f"meta.json da una versione futura dell'app ({version})")
    meta["schema_version"] = SCHEMA_VERSION
    return meta


def title_from_filename(path: Path) -> tuple[str, str]:
    """Best-effort 'Artist - Title' parsing when tags are missing."""
    name = re.sub(r"^\d+\s*[-.]\s*", "", path.stem).strip()
    parts = [p.strip() for p in name.split(" - ") if p.strip()]
    if len(parts) >= 2:
        return parts[-1], parts[0]
    return name or path.stem, ""
