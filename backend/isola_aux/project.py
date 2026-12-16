"""Per-song user settings (``project.json``): the mixer as the user left it.

Schema v1::

    {
      "schema_version": 1,
      "models": {},                      # nothing computed here (kept for uniformity)
      "updated": "2026-12-10T10:00:00+00:00",
      "mixer": {
        "master": 0.8,                   # fader position 0..1
        "tracks": {                      # by track id (stems + "click" = metronome)
          "vocals": {"fader": 0.8, "pan": 0.0, "muted": false, "solo": false},
          ...
        }
      }
    }
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

from .song import STEMS, now_iso, replace_file

SCHEMA_VERSION = 1
FILE_NAME = "project.json"
TRACK_IDS = (*STEMS, "click")


def empty() -> dict[str, Any]:
    return {"schema_version": SCHEMA_VERSION, "models": {}, "updated": now_iso(), "mixer": None}


def migrate(data: dict[str, Any]) -> dict[str, Any]:
    """Bring older files up to SCHEMA_VERSION (v1 is the first)."""
    version = data.get("schema_version", 0)
    if version > SCHEMA_VERSION:
        raise ValueError(f"project.json da una versione futura dell'app ({version})")
    data.setdefault("models", {})
    data.setdefault("mixer", None)
    data["schema_version"] = SCHEMA_VERSION
    return data


def read_project(folder: Path) -> dict[str, Any]:
    path = folder / FILE_NAME
    if not path.is_file():
        return empty()
    try:
        return migrate(json.loads(path.read_text(encoding="utf-8")))
    except json.JSONDecodeError:
        return empty()  # a damaged file only loses the mixer, never the song


def _num(value: Any, lo: float, hi: float, default: float) -> float:
    try:
        v = float(value)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(v):
        return default
    return round(min(hi, max(lo, v)), 4)


def clean_mixer(mixer: dict[str, Any]) -> dict[str, Any]:
    """Keep only known tracks and values in range."""
    tracks = {}
    for tid, t in (mixer.get("tracks") or {}).items():
        if tid not in TRACK_IDS or not isinstance(t, dict):
            continue
        tracks[tid] = {
            "fader": _num(t.get("fader"), 0.0, 1.0, 0.8),
            "pan": _num(t.get("pan"), -1.0, 1.0, 0.0),
            "muted": bool(t.get("muted", False)),
            "solo": bool(t.get("solo", False)),
        }
    return {"master": _num(mixer.get("master"), 0.0, 1.0, 0.8), "tracks": tracks}


def save_mixer(folder: Path, mixer: dict[str, Any]) -> dict[str, Any]:
    data = read_project(folder)
    data["mixer"] = clean_mixer(mixer)
    data["updated"] = now_iso()
    tmp = folder / f"{FILE_NAME}.tmp"
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    replace_file(tmp, folder / FILE_NAME)
    return data
