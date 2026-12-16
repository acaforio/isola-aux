"""Step 4: beats, downbeats, BPM and meter with beat_this (CPJKU, MIT) on CPU.

Runs on the original mix (``original.flac``): beat_this was trained on full mixes and
follows tempo changes, so the metronome can follow the real beats of the song.
Result: the ``beats`` section of ``analysis.json`` (see ``isola_aux.analysis``).
"""

from __future__ import annotations

import logging
import os
from collections import Counter
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

from .. import models
from ..analysis import read_analysis, write_section
from ..progress import Progress
from ..song import read_meta, write_meta

log = logging.getLogger(__name__)

CHECKPOINT = "final0"
MODEL_VERSION = "1.1.0"
MODEL_ID = f"beat_this-{CHECKPOINT}@{MODEL_VERSION}"
DEFAULT_BEATS_PER_BAR = 4
# downbeats further than this from any beat are dropped (they should coincide)
SNAP_SEC = 0.07
# version of summarize(): older analysis.json files are re-cleaned when read
CLEANUP_VERSION = 2
# local tempo window and octave folding (see _local_periods)
LOCAL_SEC = 12.0
# only ratios close to 2 are octave errors; e.g. 1.5 is a real change of feel
OCTAVE_FOLD = 1.7
# a detected beat is "the next one" within +-25% of the period; closer ones are extras
NEXT_TOL = 0.25
# a hole of up to this many missed beats is filled; longer ones are breaks
MAX_FILL = 3
# bars considered when choosing where the bar starts, and the vote lead needed to move
# it (downbeats are often also found halfway through the bar: those must not move it)
PHASE_WINDOW_BARS = 12
PHASE_SWITCH_VOTES = 3

# (mono float32 signal, sample rate) -> (beat times, downbeat times) in seconds
Detector = Callable[[np.ndarray, int], tuple[Sequence[float], Sequence[float]]]

_model_cache: dict[str, Detector] = {}


def _detector(progress: Progress | None = None) -> Detector:
    if CHECKPOINT not in _model_cache:
        import torch
        from beat_this.inference import Audio2Beats

        models.ensure("battute", progress)  # first use: download with progress

        torch.set_num_threads(os.cpu_count() or 4)
        _model_cache[CHECKPOINT] = Audio2Beats(checkpoint_path=CHECKPOINT, device="cpu", dbn=False)
    return _model_cache[CHECKPOINT]


def _clean_times(beats: Sequence[float]) -> np.ndarray:
    times = np.unique(np.round(np.asarray(beats, dtype=np.float64), 3))
    return times[np.isfinite(times) & (times >= 0)]


def _snap(times: np.ndarray, points: Sequence[float]) -> np.ndarray:
    """Indices of the beats that coincide (within SNAP_SEC) with the given points."""
    out: list[int] = []
    for d in np.asarray(points, dtype=np.float64):
        if not times.size or not np.isfinite(d):
            continue
        i = int(np.argmin(np.abs(times - d)))
        if abs(times[i] - d) <= SNAP_SEC and (not out or i > out[-1]):
            out.append(i)
    return np.asarray(out, dtype=int)


def _fold(values: np.ndarray, ref: float) -> np.ndarray:
    """Halves or doubles values that are about 2x (or 1/2) the reference period."""
    out = np.asarray(values, dtype=np.float64).copy()
    for _ in range(4):
        out = np.where(out > ref * OCTAVE_FOLD, out / 2, out)
        out = np.where(out < ref / OCTAVE_FOLD, out * 2, out)
    return out


def _local_periods(times: np.ndarray, ref: float) -> np.ndarray:
    """Beat period around each beat: median over +-LOCAL_SEC of the intervals, each
    folded by factors of 2 into the octave of the whole song. A stretch tracked at
    double or half speed gets the song's period; a real tempo change (not x2 or /2)
    is followed."""
    ibi = _fold(np.diff(times), ref)
    mids = (times[1:] + times[:-1]) / 2
    out = np.empty(times.size)
    for i, t in enumerate(times):
        m = np.abs(mids - t) <= LOCAL_SEC
        out[i] = float(np.median(ibi[m])) if m.any() else ref
    return out


def _regular_beats(times: np.ndarray) -> np.ndarray:
    """Keeps one beat per period: skips the extra beats of a double-speed stretch and
    fills short holes (missed beats). Long holes (a break) stay empty."""
    if times.size < 3:
        return times
    period = _local_periods(times, float(np.median(np.diff(times))))
    kept = [float(times[0])]
    i = 0  # detected beat that gives the local period
    while True:
        cur = kept[-1]
        per = float(period[i])
        # beats closer than (1 - NEXT_TOL) periods are extras (double speed): ignored
        later = np.nonzero(times > cur + (1 - NEXT_TOL) * per)[0]
        if not later.size:
            break
        near = later[np.abs(times[later] - cur - per) <= NEXT_TOL * per]
        if near.size:
            j = int(near[np.argmin(np.abs(times[near] - cur - per))])
        else:
            j = int(later[0])
            gap = float(times[j]) - cur
            n = round(gap / per)
            # fill only a whole number of missed beats (1.5 periods is a change of feel)
            if 2 <= n <= MAX_FILL + 1 and abs(gap / per - n) <= 0.2 * n:
                kept.extend(cur + gap * k / n for k in range(1, n))
        kept.append(float(times[j]))
        i = j
    return np.asarray(kept)


def _meter(spans: Sequence[int]) -> int:
    """Beats per bar from the beat counts between detected downbeats. A downbeat also
    found halfway through the bar (very common) gives spans of n/2: when both n and n/2
    occur, the longer bar wins."""
    counts = Counter(int(c) for c in spans if 2 <= c <= 8)
    if not counts:
        return DEFAULT_BEATS_PER_BAR
    best = counts.most_common(1)[0][0]
    if counts.get(best * 2, 0) >= 0.25 * counts[best] and best * 2 <= 7:
        best *= 2
    return best


def _bar_phase(n_beats: int, down_idx: np.ndarray, bpb: int) -> np.ndarray:
    """Downbeat indices on a regular bar grid. Each detected downbeat votes for its
    phase (index mod bpb) in a window of PHASE_WINDOW_BARS bars; the phase changes only
    when another one clearly wins (a real odd bar), never on a tie (a downbeat also
    found halfway through the bar)."""
    if n_beats == 0:
        return np.asarray([], dtype=int)
    if down_idx.size == 0:
        return np.arange(0, n_beats, bpb)
    half = PHASE_WINDOW_BARS * bpb // 2
    phases = down_idx % bpb
    phase = -1
    out: list[int] = []
    for i in range(n_beats):
        w = np.abs(down_idx - i) <= half
        votes = np.bincount(phases[w], minlength=bpb) if w.any() else np.zeros(bpb, int)
        top = int(votes.max())
        if phase < 0:
            # first bar: the phase of the first detected downbeat among the winners
            winners = {int(k) for k in np.nonzero(votes == top)[0]}
            phase = next((int(p) for p in phases if int(p) in winners), int(phases[0]))
        elif top >= votes[phase] + PHASE_SWITCH_VOTES:
            phase = int(np.argmax(votes))
        if i % bpb == phase:
            # after a phase change, a bar shorter than 2 beats is merged into the previous
            if out and i - out[-1] < 2:
                continue
            out.append(i)
    return np.asarray(out, dtype=int)


def summarize(beats: Sequence[float], downbeats: Sequence[float]) -> dict[str, Any]:
    """Clean the raw detection: one tempo octave, regular bars, BPM and meter.

    The raw detection is kept in ``raw`` so a better cleanup can be applied later
    (``CLEANUP_VERSION``, see ``current_analysis``).
    """
    raw_times = _clean_times(beats)
    raw_down = raw_times[_snap(raw_times, downbeats)] if raw_times.size else raw_times
    times = _regular_beats(raw_times)
    down_idx = _snap(times, raw_down)

    bpm = 0.0
    if times.size >= 2:
        bpm = round(60.0 / float(np.median(np.diff(times))), 1)
    bpb = _meter(np.diff(down_idx).tolist()) if down_idx.size >= 2 else DEFAULT_BEATS_PER_BAR
    bars = _bar_phase(times.size, down_idx, bpb)

    return {
        "times": [round(float(t), 3) for t in times],
        "downbeats": [round(float(times[i]), 3) for i in bars],
        "bpm": bpm,
        "beats_per_bar": bpb,
        "cleanup": CLEANUP_VERSION,
        "raw": {
            "times": [float(t) for t in raw_times],
            "downbeats": [float(t) for t in raw_down],
        },
    }


def current_analysis(folder: Path) -> dict[str, Any] | None:
    """analysis.json, with the beats re-cleaned if they predate ``CLEANUP_VERSION``
    (the raw detection is reused: no need to run the model again)."""
    data = read_analysis(folder)
    section = (data or {}).get("beats")
    if not data or not section or section.get("cleanup", 1) >= CLEANUP_VERSION:
        return data
    raw = section.get("raw") or section
    new = summarize(raw.get("times", []), raw.get("downbeats", []))
    data = write_section(folder, "beats", new, data["models"].get("beats", MODEL_ID))
    meta = read_meta(folder)
    meta["bpm"] = new["bpm"]
    write_meta(folder, meta)
    log.info("battute di %s ripulite (versione %d)", folder.name, CLEANUP_VERSION)
    return data


def analyze_beats(
    folder: Path, progress: Progress | None = None, detector: Detector | None = None
) -> dict[str, Any]:
    """Detect beats in ``folder/original.flac`` and store them in analysis.json."""
    progress = progress or Progress()
    progress.update(0.0)
    audio, sr = sf.read(folder / "original.flac", dtype="float32", always_2d=True)
    mono = audio.mean(axis=1)
    progress.update(0.1)
    detect = detector or _detector(progress)
    progress.update(0.2)
    beats, downbeats = detect(mono, sr)
    progress.check()
    section = summarize(beats, downbeats)
    write_section(folder, "beats", section, MODEL_ID)

    meta = read_meta(folder)
    meta["models"]["beats"] = MODEL_ID
    meta["bpm"] = section["bpm"]
    write_meta(folder, meta)
    progress.update(1.0)
    log.info(
        "battute %s: %d beat, %.1f bpm, %d/4",
        folder.name,
        len(section["times"]),
        section["bpm"],
        section["beats_per_bar"],
    )
    return section
