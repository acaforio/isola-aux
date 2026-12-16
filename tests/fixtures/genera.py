"""Generate synthetic test audio with known ground truth (no copyright, deterministic).

Usage:  .venv/Scripts/python.exe tests/fixtures/genera.py [--lungo SECONDI]

Outputs (in temp/fixtures/, git-ignored):
  - click_chords_20s.wav : 120 BPM drum-like clicks + bass + chord pad (C G Am F, one per bar)
  - click_chords_20s.json: ground truth (bpm, beat times, chords)
  - lungo_<N>s.wav       : (optional) long signal for timing benchmarks
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from isola_aux.paths import get_paths  # noqa: E402

SR = 44100
NOTE = {
    "C": 0,
    "C#": 1,
    "D": 2,
    "D#": 3,
    "E": 4,
    "F": 5,
    "F#": 6,
    "G": 7,
    "G#": 8,
    "A": 9,
    "A#": 10,
    "B": 11,
}


def midi_hz(m: float) -> float:
    return 440.0 * 2 ** ((m - 69) / 12)


def chord_notes(name: str) -> list[int]:
    minor = name.endswith("m")
    root = NOTE[name[:-1] if minor else name]
    third = 3 if minor else 4
    return [48 + root, 60 + root, 60 + root + third, 60 + root + 7]


def tone(freq: float, dur: float, amp: float, decay: float = 0.0) -> np.ndarray:
    t = np.arange(int(dur * SR)) / SR
    env = np.exp(-decay * t) if decay else np.ones_like(t)
    sig = sum(np.sin(2 * np.pi * freq * k * t) / k for k in (1, 2, 3))
    return (amp * env * sig).astype(np.float32)


def render(
    seconds: float, bpm: float = 120.0, progression=("C", "G", "Am", "F")
) -> tuple[np.ndarray, dict]:
    n = int(seconds * SR)
    out = np.zeros((n, 2), dtype=np.float32)
    beat = 60.0 / bpm
    bar = 4 * beat
    rng = np.random.default_rng(0)
    beats, chords = [], []
    t = 0.0
    i = 0
    while t < seconds - 1e-6:
        s = int(t * SR)
        accent = i % 4 == 0
        noise = rng.standard_normal(int(0.05 * SR)).astype(np.float32)
        click = noise * np.exp(-np.arange(noise.size) / (0.008 * SR)) * (0.9 if accent else 0.5)
        e = min(n, s + click.size)
        out[s:e] += click[: e - s, None]
        beats.append(round(t, 4))
        if accent:
            name = progression[(i // 4) % len(progression)]
            chords.append(
                {"start": round(t, 4), "end": round(min(t + bar, seconds), 4), "chord": name}
            )
            for m in chord_notes(name):
                seg = tone(midi_hz(m), min(bar, seconds - t), 0.06, decay=0.4)
                e = min(n, s + seg.size)
                out[s:e, 0] += seg[: e - s]
                out[s:e, 1] += seg[: e - s]
        t += beat
        i += 1
    peak = np.abs(out).max()
    out *= 0.8 / peak
    truth = {
        "sr": SR,
        "bpm": bpm,
        "beats": beats,
        "downbeats": beats[::4],
        "chords": chords,
        "key": "C",
    }
    return out, truth


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--lungo", type=float, default=0, help="also write a long signal of N seconds")
    args = ap.parse_args()
    dest = get_paths().temp / "fixtures"
    dest.mkdir(parents=True, exist_ok=True)

    audio, truth = render(20.0)
    sf.write(dest / "click_chords_20s.wav", audio, SR)
    (dest / "click_chords_20s.json").write_text(json.dumps(truth, indent=1), encoding="utf-8")
    print(f"scritto {dest / 'click_chords_20s.wav'}")
    if args.lungo:
        audio, _ = render(args.lungo)
        name = dest / f"lungo_{int(args.lungo)}s.wav"
        sf.write(name, audio, SR)
        print(f"scritto {name}")


if __name__ == "__main__":
    main()
