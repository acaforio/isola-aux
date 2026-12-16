"""Per-song musical analysis (``analysis.json``) with schema versioning.

One file collects everything computed once after import and then played back in sync:
beats and bars (Phase 4), chords and key (Phase 5), lyrics timing (Phase 6). Each step
updates only its own section and records the model it used in ``models``.

Schema v1::

    {
      "schema_version": 1,
      "models": {"beats": "beat_this-final0@1.1.0"},
      "updated": "2026-12-08T10:00:00+00:00",
      "beats": {
        "times": [0.52, 1.03, ...],      # every beat, seconds in the original audio
        "downbeats": [0.52, 2.55, ...],  # first beat of each bar (subset of times)
        "bpm": 118.4,                     # from the median beat interval
        "beats_per_bar": 4
      },
      "chords": {                          # Phase 5, optional
        "segments": [{"start": 0.0, "end": 2.1, "root": 3, "quality": "min",
                      "label": "Ebm"}, ...],  # root null + label "N" = no chord
        "algorithm": 1, "source": "stems"
      },
      "key": {"tonic": 3, "mode": "minor", "label": "Ebm", "confidence": 0.6,
              "a4_hz": 438.2, "tuning_cents": -7.9},
      "lyrics": {                          # Phase 6, optional (see pipeline/lyrics.py)
        "lines": [{"start": 60.25, "end": 69.4, "text": "...", "words": [...]}],
        "source": "lrclib", "offset": 0.0, "algorithm": 1
      }
    }

Sections are optional and added by their step: a new section is not a format change.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .song import now_iso, replace_file

SCHEMA_VERSION = 1
FILE_NAME = "analysis.json"


def empty() -> dict[str, Any]:
    return {"schema_version": SCHEMA_VERSION, "models": {}, "updated": now_iso()}


def migrate(data: dict[str, Any]) -> dict[str, Any]:
    """Bring older analysis files up to SCHEMA_VERSION (v1 is the first)."""
    version = data.get("schema_version", 0)
    if version > SCHEMA_VERSION:
        raise ValueError(f"analysis.json da una versione futura dell'app ({version})")
    data.setdefault("models", {})
    data["schema_version"] = SCHEMA_VERSION
    return data


def read_analysis(folder: Path) -> dict[str, Any] | None:
    path = folder / FILE_NAME
    if not path.is_file():
        return None
    return migrate(json.loads(path.read_text(encoding="utf-8")))


def write_section(folder: Path, name: str, section: dict[str, Any], model: str) -> dict[str, Any]:
    """Replace one section, record its model, write atomically. Returns the whole file."""
    return write_sections(folder, {name: (section, model)})


def write_sections(folder: Path, sections: dict[str, tuple[dict[str, Any], str]]) -> dict[str, Any]:
    """Replace several sections ({name: (section, model)}) in one atomic write."""
    data = read_analysis(folder) or empty()
    for name, (section, model) in sections.items():
        data[name] = section
        data["models"][name] = model
    data["updated"] = now_iso()
    tmp = folder / f"{FILE_NAME}.tmp"
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    replace_file(tmp, folder / FILE_NAME)
    return data
