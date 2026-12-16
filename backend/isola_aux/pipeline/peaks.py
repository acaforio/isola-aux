"""Step 3: waveform overview (peaks.json) for the UI.

Format (schema 1):
    {"schema_version": 1, "rate": 100, "duration": s,
     "tracks": {"original": [0..255, ...], "vocals": [...], ...}}
One value per 1/rate seconds = max |sample| over both channels, scaled to 0..255
against the loudest track, with a gentle sqrt curve so quiet parts stay visible.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import numpy as np
import soundfile as sf

from ..progress import Progress
from ..song import read_meta, write_meta

PEAKS_RATE = 100
SCHEMA_VERSION = 1


def peaks_of(audio: np.ndarray, sr: int, rate: int = PEAKS_RATE) -> np.ndarray:
    """Max absolute value per bin, shape (bins,), float32."""
    mono = np.abs(audio).max(axis=1) if audio.ndim == 2 else np.abs(audio)
    hop = sr // rate
    bins = int(np.ceil(mono.size / hop))
    padded = np.zeros(bins * hop, dtype=np.float32)
    padded[: mono.size] = mono
    return padded.reshape(bins, hop).max(axis=1)


def build_peaks(folder: Path, progress: Progress | None = None) -> Path:
    progress = progress or Progress()
    meta = read_meta(folder)
    files = {"original": folder / "original.flac"}
    files.update({s: folder / "stems" / f"{s}.flac" for s in meta.get("stems", [])})

    raw: dict[str, np.ndarray] = {}
    for i, (name, path) in enumerate(files.items()):
        audio, sr = sf.read(path, dtype="float32", always_2d=True)
        raw[name] = peaks_of(audio, sr)
        progress.update((i + 1) / len(files))

    top = max(float(p.max()) for p in raw.values()) or 1.0
    tracks = {
        name: np.round(np.sqrt(np.clip(p / top, 0, 1)) * 255).astype(int).tolist()
        for name, p in raw.items()
    }
    data = {
        "schema_version": SCHEMA_VERSION,
        "rate": PEAKS_RATE,
        "duration": meta["duration"],
        "tracks": tracks,
    }
    out = folder / "peaks.json"
    tmp = folder / "peaks.json.tmp"
    tmp.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, out)
    meta["status"] = "pronto"
    write_meta(folder, meta)
    return out
