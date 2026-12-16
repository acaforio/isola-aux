"""Create a fake, already-separated song (5 synthetic stems) for UI and e2e tests.

Usage:  .venv/Scripts/python.exe tests/fixtures/brano_finto.py <data_dir> [--secondi 20]
        [--id brano-di-prova] [--titolo "Brano di prova"]

Chords C G Am F (one per bar, key C). The song has a 'pronto' status, peaks.json and an
empty "other" stem (below the -50 dB threshold), so the UI path for empty tracks is
exercised too.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from isola_aux.pipeline.peaks import build_peaks  # noqa: E402
from isola_aux.song import STEMS, new_meta, write_meta  # noqa: E402

SR = 44100


def stems(seconds: float) -> dict[str, np.ndarray]:
    n = int(seconds * SR)
    t = np.arange(n) / SR
    beat = (t * 2) % 1  # 120 BPM
    bar = (t / 2).astype(int) % 4
    roots = np.array([130.81, 98.0, 110.0, 87.31])[bar]  # C G A F
    env = np.exp(-beat * 8)
    drums = (
        0.6
        * env
        * np.sign(np.sin(2 * np.pi * 60 * t))
        * (np.random.default_rng(1).random(n) * 0.6 + 0.4)
    )
    bass = 0.45 * np.sin(2 * np.pi * np.cumsum(roots) / SR) * (0.6 + 0.4 * env)
    # guitar strums the triads C G Am F (root, third, fifth), one per bar
    thirds = np.array([4, 4, 3, 4])[bar]
    strum = np.exp(-((t * 4) % 1) * 3)
    triad = sum(
        w * np.sin(2 * np.pi * np.cumsum(roots * 2 * 2 ** (k / 12)) / SR)
        for k, w in ((0, 1.0), (thirds, 0.8), (7, 0.8))
    )
    guitar = 0.3 / 2.6 * triad * strum
    vocals = (
        0.35
        * np.sin(2 * np.pi * (440 + 30 * np.sin(2 * np.pi * 0.25 * t)) * t)
        * (np.sin(np.pi * t / 4) ** 2)
    )
    other = 1e-5 * np.sin(2 * np.pi * 1000 * t)
    out = {"vocals": vocals, "drums": drums, "bass": bass, "guitar": guitar, "other": other}
    return {k: np.stack([v, v * 0.9], axis=1).astype(np.float32) for k, v in out.items()}


def make(
    data_dir: Path,
    seconds: float,
    song_id: str = "brano-di-prova",
    title: str = "Brano di prova",
) -> Path:
    folder = data_dir / "brani" / song_id
    (folder / "stems").mkdir(parents=True, exist_ok=True)
    parts = stems(seconds)
    mix = sum(parts.values())
    sf.write(folder / "original.flac", np.clip(mix, -1, 1), SR, subtype="PCM_16")
    levels = {}
    for name in STEMS:
        sf.write(folder / "stems" / f"{name}.flac", parts[name], SR, subtype="PCM_16")
        rms = float(np.sqrt(np.mean(parts[name] ** 2)))
        levels[name] = round(20 * np.log10(max(rms, 1e-9)), 1)
    meta = new_meta(song_id, title, "Isola Aux", {"type": "test"})
    meta.update(duration=seconds, stems=list(STEMS), stem_levels_db=levels, status="separato")
    write_meta(folder, meta)
    build_peaks(folder)
    return folder


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("data_dir", type=Path)
    ap.add_argument("--secondi", type=float, default=20.0)
    ap.add_argument("--id", default="brano-di-prova")
    ap.add_argument("--titolo", default="Brano di prova")
    args = ap.parse_args()
    print(make(args.data_dir, args.secondi, args.id, args.titolo))
