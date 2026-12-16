"""Step 5: chords, key and tuning of a song, stored in analysis.json.

Ways to get the chords (``method`` in the ``chords`` section):

- ``lv-chordia`` (default, "Completa"): the ISMIR 2019 large-vocabulary model (MIT,
  PyTorch, CPU, ~10 s per song). Sevenths, sus, dim, aug, 9/11/13 and inversions.
  It runs on the original mix (it was trained on full mixes).
- ``librosa`` ("Rapida"): our template method, major and minor triads only. Input:
  bass + guitar + other stems (no vocals, no drums), or the mix when not separated.
- ``testo``: chords pasted from a song sheet (any website). Only those chords are
  allowed and their order guides the changes: the audio says *when* (alignment).
- ``lab``: a timed chord file (``start end label``, the format of free research
  datasets and of Chordino); used as it is.

All of them also measure the song's A4 (``librosa.estimate_tuning``) and its key
(Krumhansl-Kessler on the chroma + the chords heard), and snap chord changes to the
beats when the beats are known. Manual corrections replace the segments and keep the
automatic ones in ``auto``, so they can be restored.
"""

from __future__ import annotations

import logging
import os
import warnings
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

from ..analysis import read_analysis, write_sections
from ..progress import Progress
from ..song import read_meta, write_meta
from .chord_names import (
    QUALITIES,
    chord_dict,
    chord_label,
    key_label,
    parse_harte,
    parse_lab,
    parse_sheet,
    uses_flats,
)

__all__ = ["chord_label", "key_label", "uses_flats"]  # re-exported for callers and tests

log = logging.getLogger(__name__)

ALGORITHM_VERSION = 2
METHODS = ("lv-chordia", "librosa")
DEFAULT_METHOD = "lv-chordia"
LV_DICTIONARY = "submission"
CHORD_STEMS = ("bass", "guitar", "other")
SR = 22050
HOP = 2048  # ~93 ms per frame at 22.05 kHz
BINS_PER_OCTAVE = 36
N_OCTAVES = 7  # C1 .. B7
BASS_OCTAVES = 2  # C1 .. B2 make the bass chroma
# frame grid when the song has no beats: one "beat" every half second
FALLBACK_STEP_SEC = 0.5

# emission sharpness: how much a better template match counts against smoothing
BETA = 8.0
BASS_WEIGHT = 0.35
# "no chord" wins when no chord correlates better than this with the beat's chroma
N_THRESHOLD = 0.25
# beats quieter than this (dB below the loudest beats) are "no chord"
SILENCE_DB = 40.0
# probability of a chord change on: first beat of the bar, middle beat, other beats
P_CHANGE_DOWNBEAT = 0.30
P_CHANGE_MIDBAR = 0.10
P_CHANGE_OTHER = 0.03
# a model's chord change closer than this share of a beat to a beat moves onto it
SNAP_SHARE = 0.4
# changes shorter than this are dropped (seconds)
MIN_SEGMENT_SEC = 0.15

# Krumhansl-Kessler key profiles (C major / C minor)
KK_MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
KK_MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
# diatonic triads of a major key: (interval from the tonic, quality)
MAJOR_KEY_CHORDS = ((0, "maj"), (2, "min"), (4, "min"), (5, "maj"), (7, "maj"), (9, "min"))

MODEL_ID = f"isola-chords@{ALGORITHM_VERSION}"

Chord = tuple[int | None, str | None, int | None]  # root, quality, bass


def _librosa_version() -> str:
    import librosa

    return librosa.__version__


def model_id(method: str) -> str:
    if method == "lv-chordia":
        from importlib.metadata import version

        return f"lv-chordia-{version('lv-chordia')}+{MODEL_ID}"
    if method == "librosa":
        return f"{MODEL_ID}+librosa-{_librosa_version()}"
    return f"{method}+{MODEL_ID}"


# ---------------------------------------------------------------- templates


def _unit(x: np.ndarray) -> np.ndarray:
    norm = np.linalg.norm(x, axis=0, keepdims=True)
    return x / np.where(norm > 1e-9, norm, 1.0)


def _centered(x: np.ndarray) -> np.ndarray:
    """Columns minus their mean, unit norm: a dot product is then a correlation, so the
    flat background of real recordings (harmonics, noise) does not count."""
    return _unit(x - x.mean(axis=0, keepdims=True))


def chord_template(root: int, quality: str) -> np.ndarray:
    """Chroma template: root 1, third 0.85, fifth 0.9, other notes 0.6."""
    t = np.zeros(12)
    q = QUALITIES.get(quality, QUALITIES["maj"])
    for k, iv in enumerate(q.intervals):
        weight = 1.0 if k == 0 else 0.85 if k == 1 else 0.9 if iv == 7 else 0.6
        t[(root + iv) % 12] = max(t[(root + iv) % 12], weight)
    return t


def _templates(states: Sequence[Chord]) -> np.ndarray:
    """Zero-mean, unit-norm templates (rows); "no chord" has a zero row."""
    rows = [chord_template(r, q or "maj") if r is not None else np.zeros(12) for r, q, _b in states]
    t = _centered(np.asarray(rows).T).T
    for i, (r, _q, _b) in enumerate(states):
        if r is None:
            t[i] = 0.0
    return t


# 24 triads + N: the "Rapida" method
STATES: list[Chord] = [(r, q, None) for q in ("maj", "min") for r in range(12)] + [
    (None, None, None)
]
TEMPLATES = _templates(STATES)
N_STATE = len(STATES) - 1


# ---------------------------------------------------------------- audio and features


def _resample(mono: np.ndarray, sr: int) -> np.ndarray:
    import librosa

    mono = np.ascontiguousarray(mono, dtype=np.float32)
    if sr != SR:
        mono = librosa.resample(mono, orig_sr=sr, target_sr=SR, res_type="soxr_hq")
    return mono


def _load_mono(folder: Path) -> tuple[np.ndarray, str]:
    """Sum of the pitched stems (or the original mix), mono at SR."""
    stems = [folder / "stems" / f"{s}.flac" for s in CHORD_STEMS]
    if all(p.is_file() for p in stems):
        parts = [sf.read(p, dtype="float32", always_2d=True) for p in stems]
        sr = parts[0][1]
        n = min(a.shape[0] for a, _ in parts)
        return _resample(sum(a[:n].mean(axis=1) for a, _ in parts), sr), "stems"
    return _load_original(folder), "original"


def _load_original(folder: Path) -> np.ndarray:
    audio, sr = sf.read(folder / "original.flac", dtype="float32", always_2d=True)
    return _resample(audio.mean(axis=1), sr)


def estimate_tuning(y: np.ndarray) -> float:
    """Tuning offset in semitones (-0.5..0.5) from 440 Hz."""
    import librosa

    if not np.any(y):
        return 0.0
    t = float(librosa.estimate_tuning(y=y, sr=SR, bins_per_octave=12))
    return t if np.isfinite(t) else 0.0


def chroma_frames(y: np.ndarray, tuning: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(bass chroma, treble chroma, frame energy), each with one column per frame."""
    import librosa

    c = np.abs(
        librosa.cqt(
            y,
            sr=SR,
            hop_length=HOP,
            fmin=librosa.note_to_hz("C1"),
            n_bins=N_OCTAVES * BINS_PER_OCTAVE,
            bins_per_octave=BINS_PER_OCTAVE,
            # librosa wants the offset in fractions of a CQT bin
            tuning=tuning * BINS_PER_OCTAVE / 12,
        )
    )
    energy = np.sqrt(np.mean(c**2, axis=0))
    logc = np.log1p(100.0 * c / (c.max() or 1.0))
    split = BASS_OCTAVES * BINS_PER_OCTAVE
    fold_bass = librosa.filters.cq_to_chroma(
        split, bins_per_octave=BINS_PER_OCTAVE, fmin=librosa.note_to_hz("C1")
    )
    fold_treble = librosa.filters.cq_to_chroma(
        logc.shape[0] - split,
        bins_per_octave=BINS_PER_OCTAVE,
        fmin=librosa.note_to_hz("C3"),
    )
    return fold_bass @ logc[:split], fold_treble @ logc[split:], energy


def beat_bounds(beat_times: Sequence[float], duration: float) -> np.ndarray:
    """Segment boundaries in seconds: 0, every beat, the end."""
    b = np.asarray([t for t in beat_times if 0 < t < duration], dtype=np.float64)
    if b.size < 2:
        b = np.arange(FALLBACK_STEP_SEC, duration, FALLBACK_STEP_SEC)
    return np.concatenate([[0.0], b, [duration]])


def sync(features: np.ndarray, bounds: np.ndarray) -> np.ndarray:
    """Median of the frames inside each segment (columns = segments)."""
    n_frames = features.shape[-1]
    idx = np.clip(np.round(bounds * SR / HOP).astype(int), 0, n_frames)
    out = np.zeros(features.shape[:-1] + (bounds.size - 1,))
    for k in range(bounds.size - 1):
        a, b = idx[k], max(idx[k + 1], idx[k] + 1)
        part = features[..., a : min(b, n_frames)]
        if part.shape[-1]:
            out[..., k] = np.median(part, axis=-1)
    return out


class Features:
    """Beat-synchronous chroma of a song, shared by every method."""

    def __init__(
        self,
        y: np.ndarray,
        beat_times: Sequence[float],
        downbeats: Sequence[float],
        beats_per_bar: int = 4,
    ) -> None:
        self.duration = y.size / SR
        self.tuning = estimate_tuning(y)
        bass_f, treble_f, energy_f = chroma_frames(y, self.tuning)
        self.has_beats = len([t for t in beat_times if 0 < t < self.duration]) >= 2
        self.bounds = beat_bounds(beat_times, self.duration)
        self.bass = sync(bass_f, self.bounds)
        self.treble = sync(treble_f, self.bounds)
        self.energy = sync(energy_f[None, :], self.bounds)[0]
        self.p_change = change_probs(self.bounds, downbeats, beats_per_bar)

    @property
    def a4_hz(self) -> float:
        return round(440.0 * 2 ** (self.tuning / 12), 1)

    def key(self, segs: Sequence[dict[str, Any]]) -> dict[str, Any]:
        weights = self.energy / (self.energy.max() or 1.0)
        key = estimate_key(self.treble + self.bass, weights, durations(segs))
        key["a4_hz"] = self.a4_hz
        key["tuning_cents"] = round(100 * self.tuning, 1)
        return key


# ---------------------------------------------------------------- decoding


def emissions(
    bass: np.ndarray,
    treble: np.ndarray,
    energy: np.ndarray,
    states: Sequence[Chord] = STATES,
    templates: np.ndarray = TEMPLATES,
    beta: float = BETA,
) -> np.ndarray:
    """Log-scores (states x segments) of each chord for each segment."""
    sim = templates @ _centered(treble)
    b = _centered(bass)
    for s, (root, _q, low) in enumerate(states):
        if root is None:
            sim[s] = N_THRESHOLD
        else:
            sim[s] += BASS_WEIGHT * b[root if low is None else low]
    loud = np.percentile(energy, 90) if energy.size else 0.0
    quiet = 20 * np.log10(np.maximum(energy, 1e-12) / max(loud, 1e-12)) < -SILENCE_DB
    sim[:, quiet] = 0.0
    for s, (root, _q, _b) in enumerate(states):
        if root is None:
            sim[s, quiet] = 1.0
    return beta * sim


def change_probs(bounds: np.ndarray, downbeats: Sequence[float], beats_per_bar: int) -> np.ndarray:
    """Probability of a chord change at the start of each segment."""
    starts = bounds[:-1]
    p = np.full(starts.size, P_CHANGE_OTHER)
    down = np.asarray(downbeats, dtype=np.float64)
    if down.size == 0:
        p[:] = P_CHANGE_MIDBAR
        return p
    pos = np.searchsorted(down - 1e-3, starts, side="right") - 1
    beat_idx = np.zeros(starts.size, dtype=int)
    for k in range(1, starts.size):
        beat_idx[k] = 0 if pos[k] != pos[k - 1] else beat_idx[k - 1] + 1
    p[(beat_idx == 0) & (pos >= 0)] = P_CHANGE_DOWNBEAT
    if beats_per_bar % 2 == 0 and beats_per_bar >= 4:
        p[beat_idx == beats_per_bar // 2] = P_CHANGE_MIDBAR
    return p


def viterbi(
    scores: np.ndarray, p_change: np.ndarray, trans: np.ndarray | None = None
) -> np.ndarray:
    """Most likely state path. Staying is likely; a change (probability per beat) goes to
    the other states uniformly, or as ``trans`` says (rows: from, sum 1, no diagonal)."""
    n_states, n = scores.shape
    if n == 0:
        return np.zeros(0, dtype=int)
    if trans is None:
        trans = (1 - np.eye(n_states)) / max(n_states - 1, 1)
    log_t = np.log(np.maximum(trans, 1e-12))
    back = np.zeros((n, n_states), dtype=int)
    acc = scores[:, 0].copy()
    eye = np.eye(n_states, dtype=bool)
    for t in range(1, n):
        p = p_change[t]
        step = np.where(eye, np.log(1 - p), np.log(p) + log_t)  # [from, to]
        cand = acc[:, None] + step
        back[t] = np.argmax(cand, axis=0)
        acc = cand[back[t], np.arange(n_states)] + scores[:, t]
    path = np.zeros(n, dtype=int)
    path[-1] = int(np.argmax(acc))
    for t in range(n - 1, 0, -1):
        path[t - 1] = back[t, path[t]]
    return path


def path_segments(
    path: np.ndarray, bounds: np.ndarray, states: Sequence[Chord]
) -> list[dict[str, Any]]:
    return merge(
        [
            chord_dict(bounds[k], bounds[k + 1], *states[int(s)], flats=True)
            for k, s in enumerate(path)
        ]
    )


def merge(segs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Joins consecutive equal chords and drops empty segments."""
    out: list[dict[str, Any]] = []
    for s in segs:
        if s["end"] - s["start"] <= 1e-6:
            continue
        last = out[-1] if out else None
        same = last and all(last[k] == s[k] for k in ("root", "quality", "bass"))
        if same and abs(last["end"] - s["start"]) < 1e-3:
            last["end"] = s["end"]
        else:
            out.append(dict(s))
    return out


def relabel(segs: list[dict[str, Any]], key: dict[str, Any]) -> list[dict[str, Any]]:
    """Writes each label with the key's spelling (flats or sharps)."""
    flats = uses_flats(key["tonic"], key["mode"])
    for s in segs:
        s["label"] = chord_label(s["root"], s["quality"], flats, s.get("bass"))
    return segs


def snap_to_beats(segs: list[dict[str, Any]], beats: Sequence[float]) -> list[dict[str, Any]]:
    """Moves each change onto the nearest beat when close to it, then drops the slivers
    left behind (a change a model puts 80 ms before the beat belongs on the beat)."""
    b = np.asarray(sorted(beats), dtype=np.float64)
    if b.size < 2 or not segs:
        return merge(segs)
    period = float(np.median(np.diff(b)))
    out = [dict(s) for s in segs]
    for k in range(1, len(out)):
        t = out[k]["start"]
        i = int(np.argmin(np.abs(b - t)))
        if abs(b[i] - t) <= SNAP_SHARE * period:
            out[k]["start"] = out[k - 1]["end"] = round(float(b[i]), 3)
    kept = [s for s in out if s["end"] - s["start"] >= MIN_SEGMENT_SEC]
    for k in range(1, len(kept)):  # close the gaps of the dropped slivers
        kept[k]["start"] = kept[k - 1]["end"]
    if kept:
        kept[0]["start"] = 0.0
        kept[-1]["end"] = segs[-1]["end"]
    return merge(kept)


# ---------------------------------------------------------------- key


def durations(segs: Sequence[dict[str, Any]]) -> np.ndarray:
    """Seconds spent on each (root, major/minor family) chord: 12 x 2."""
    dur = np.zeros((12, 2))
    for s in segs:
        if s["root"] is None:
            continue
        triad = QUALITIES.get(s["quality"] or "maj", QUALITIES["maj"]).triad
        if triad in ("maj", "min"):
            dur[s["root"], 0 if triad == "maj" else 1] += s["end"] - s["start"]
    return dur


def estimate_key(chroma: np.ndarray, weights: np.ndarray, dur: np.ndarray) -> dict[str, Any]:
    """Key from the energy-weighted song chroma (Krumhansl-Kessler) plus the time spent
    on each key's diatonic chords (tells a major key from its relative minor)."""
    profile = (_centered(chroma) * weights).sum(axis=1)
    total = dur.sum() or 1.0
    scores: list[tuple[float, int, str]] = []
    for tonic in range(12):
        for mode, kk in (("major", KK_MAJOR), ("minor", KK_MINOR)):
            r = float(np.corrcoef(profile, np.roll(kk, tonic))[0, 1]) if profile.any() else 0.0
            rel = tonic if mode == "major" else (tonic + 3) % 12  # relative major
            diatonic = sum(dur[(rel + i) % 12, 0 if q == "maj" else 1] for i, q in MAJOR_KEY_CHORDS)
            home = dur[tonic, 0 if mode == "major" else 1]
            score = r + 0.5 * diatonic / total + 1.0 * home / total
            scores.append((score, tonic, mode))
    scores.sort(reverse=True)
    best, tonic, mode = scores[0]
    second = scores[1][0]
    return {
        "tonic": tonic,
        "mode": mode,
        "label": key_label(tonic, mode),
        "confidence": round(float(max(0.0, min(1.0, (best - second) * 5))), 2),
    }


# ---------------------------------------------------------------- methods


def detect(
    y: np.ndarray,
    beat_times: Sequence[float],
    downbeats: Sequence[float],
    beats_per_bar: int = 4,
    progress: Progress | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """ "Rapida": major/minor triads by templates. Returns (chords section, key section)."""
    progress = progress or Progress()
    f = Features(y, beat_times, downbeats, beats_per_bar)
    progress.update(0.7)
    path = viterbi(emissions(f.bass, f.treble, f.energy), f.p_change)
    segs = path_segments(path, f.bounds, STATES)
    key = f.key(segs)
    progress.update(0.9)
    return _section(relabel(segs, key), "librosa"), key


_lv_cache: dict[str, Any] = {}


def _lv_models() -> tuple[list[Any], Any]:
    """The 5 networks of the lv-chordia ensemble and its HMM decoder (loaded once)."""
    if "nets" not in _lv_cache:
        import importlib.resources

        import torch

        torch.set_num_threads(os.cpu_count() or 4)
        with warnings.catch_warnings():  # pydub warns that it has no ffmpeg: not used
            warnings.simplefilter("ignore")
            from lv_chordia.chord_recognition import (
                MODEL_NAMES,
                ChordNet,
                NetworkInterface,
                XHMMDecoder,
            )
        with importlib.resources.path("lv_chordia.data", f"{LV_DICTIONARY}_chord_list.txt") as p:
            _lv_cache["hmm"] = XHMMDecoder(template_file=str(p))
        _lv_cache["nets"] = [
            NetworkInterface(ChordNet(None), name, load_checkpoint=False) for name in MODEL_NAMES
        ]
    return _lv_cache["nets"], _lv_cache["hmm"]


def lv_chordia_labels(y: np.ndarray, progress: Progress | None = None) -> list[tuple]:
    """(start, end, Harte label) from the lv-chordia ensemble, for mono audio at SR."""
    progress = progress or Progress()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        from lv_chordia.chord_recognition import CQTV2, DataEntry, io
    nets, hmm = _lv_models()
    entry = DataEntry()  # no name: the library caches nothing on disk
    entry.prop.set("sr", SR)
    entry.prop.set("hop_length", 512)
    entry.append_data(np.asarray(y, dtype=np.float32), io.MusicIO, "music")
    entry.append_extractor(CQTV2, "cqt")
    probs = []
    for k, net in enumerate(nets):
        probs.append(net.inference(entry.cqt))
        progress.update((k + 1) / len(nets))
    mean = [np.mean([p[i] for p in probs], axis=0) for i in range(len(probs[0]))]
    return [(float(s), float(e), str(c)) for s, e, c in hmm.decode_to_chordlab(entry, mean, False)]


def detect_lv(
    mix: np.ndarray,
    harmonic: np.ndarray,
    beat_times: Sequence[float],
    downbeats: Sequence[float],
    beats_per_bar: int = 4,
    progress: Progress | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """ "Completa": lv-chordia on the mix; tuning and key from the pitched stems."""
    progress = progress or Progress()
    f = Features(harmonic, beat_times, downbeats, beats_per_bar)
    progress.update(0.2)
    sub = Progress(lambda v, _s: progress.update(0.2 + 0.7 * v), progress.cancel_event)
    labels = lv_chordia_labels(mix, sub)
    segs = [chord_dict(s, e, *parse_harte(c), flats=True) for s, e, c in labels]
    if segs:
        segs[-1]["end"] = round(f.duration, 3)
    if f.has_beats:
        segs = snap_to_beats(segs, f.bounds[1:-1])
    key = f.key(segs)
    return _section(relabel(merge(segs), key), "lv-chordia"), key


# share of the sounding beats that must get a chord of the sheet, else it does not fit
SHEET_MIN_COVERAGE = 0.5
# a transposed sheet must fit this much better than the sheet as written
SHEET_SHIFT_MARGIN = 1.03


def _shift(c: Chord, k: int) -> Chord:
    root, quality, bass = c
    if root is None:
        return c
    return ((root + k) % 12, quality, None if bass is None else (bass + k) % 12)


def align_sheet(
    y: np.ndarray,
    sheet: Sequence[Chord],
    beat_times: Sequence[float],
    downbeats: Sequence[float],
    beats_per_bar: int = 4,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Chords of a song sheet placed on the audio: only the sheet's chords are allowed
    (plus "no chord"), and a change prefers the chord that follows on the sheet.

    Chord sites write guitar shapes: with a capo or a guitar tuned down (half a step is
    common in rock) the sheet is in another key than the audio. Every transposition of
    the sheet is tried and the one that fits the audio best is used (``sheet_shift``:
    semitones added to the sheet). A sheet that fits in no key is refused."""
    if not sheet:
        raise ValueError("nel testo non ci sono accordi riconoscibili")
    written: list[Chord] = list(dict.fromkeys(sheet)) + [(None, None, None)]
    index = {c: i for i, c in enumerate(written)}
    n = len(written)
    counts = np.full((n, n), 0.05)
    for a, b in zip(sheet, sheet[1:], strict=False):
        if a != b:
            counts[index[a], index[b]] += 1.0
    counts[:, -1] += 0.3  # into and out of "no chord" (intro, breaks, end)
    counts[-1, :] += 0.3
    np.fill_diagonal(counts, 0.0)
    trans = counts / counts.sum(axis=1, keepdims=True)

    f = Features(y, beat_times, downbeats, beats_per_bar)
    loud = np.percentile(f.energy, 90) if f.energy.size else 0.0
    sounding = 20 * np.log10(np.maximum(f.energy, 1e-12) / max(loud, 1e-12)) >= -SILENCE_DB
    fits = []
    for k in range(12):
        vocab = [_shift(c, k) for c in written]
        scores = emissions(f.bass, f.treble, f.energy, vocab, _templates(vocab), BETA * 1.5)
        path = viterbi(scores, f.p_change, trans)
        fit = float(scores[path, np.arange(path.size)].sum())
        coverage = float(((path != n - 1) & sounding).sum()) / max(int(sounding.sum()), 1)
        fits.append((fit, coverage, k, vocab, path))
    best = max(fits, key=lambda x: x[0])
    as_written = fits[0]
    # keep the sheet as written unless another key is clearly better
    if as_written[1] >= SHEET_MIN_COVERAGE and best[0] < as_written[0] * SHEET_SHIFT_MARGIN:
        best = as_written
    fit, coverage, k, vocab, path = best
    if coverage < SHEET_MIN_COVERAGE:
        raise ValueError(
            "gli accordi del testo non corrispondono alla musica, nemmeno trasposti: "
            "controlla che il testo sia di questo brano"
        )
    segs = path_segments(path, f.bounds, vocab)
    key = f.key(segs)
    section = _section(relabel(segs, key), "testo")
    section["sheet_shift"] = k if k <= 6 else k - 12
    log.info(
        "testo allineato: trasposto di %+d, accordi sul %.0f%% dei battiti",
        section["sheet_shift"],
        100 * coverage,
    )
    return section, key


def _section(segs: list[dict[str, Any]], method: str) -> dict[str, Any]:
    return {"segments": segs, "method": method, "algorithm": ALGORITHM_VERSION, "edited": False}


# ---------------------------------------------------------------- song level


def _beats(folder: Path) -> tuple[list[float], list[float], int]:
    b = (read_analysis(folder) or {}).get("beats") or {}
    return b.get("times", []), b.get("downbeats", []), int(b.get("beats_per_bar", 4))


def _store(folder: Path, chords: dict[str, Any], key: dict[str, Any], model: str) -> None:
    write_sections(folder, {"chords": (chords, model), "key": (key, model)})
    meta = read_meta(folder)
    meta["models"]["chords"] = model
    meta["key"] = key["label"]
    meta["a4_hz"] = key["a4_hz"]
    write_meta(folder, meta)


def needs_chords(folder: Path) -> bool:
    """True when the song has no chords yet, or chords from an older "Rapida" algorithm."""
    data = read_analysis(folder) or {}
    chords = data.get("chords")
    if not chords or not data.get("key"):
        return True
    model = data.get("models", {}).get("chords", "")
    return chords.get("method", "librosa") == "librosa" and not model.startswith(MODEL_ID + "+")


def analyze_chords(
    folder: Path, progress: Progress | None = None, method: str = DEFAULT_METHOD
) -> dict[str, Any]:
    """Detect chords, key and tuning of a song and store them in analysis.json."""
    if method not in METHODS:
        raise ValueError(f"metodo di analisi degli accordi sconosciuto: {method}")
    progress = progress or Progress()
    progress.update(0.0)
    harmonic, source = _load_mono(folder)
    progress.update(0.1)
    beats = _beats(folder)
    sub = Progress(lambda v, _s: progress.update(0.1 + 0.85 * v), progress.cancel_event)
    if method == "lv-chordia":
        mix = _load_original(folder) if source == "stems" else harmonic
        chords, key = detect_lv(mix, harmonic, *beats, progress=sub)
        chords["source"] = "original"
    else:
        chords, key = detect(harmonic, *beats, progress=sub)
        chords["source"] = source
    progress.check()
    _store(folder, chords, key, model_id(method))
    progress.update(1.0)
    log.info(
        "accordi %s (%s): %d segmenti, tonalità %s, La %.1f Hz",
        folder.name,
        method,
        len(chords["segments"]),
        key["label"],
        key["a4_hz"],
    )
    return {"chords": chords, "key": key}


def import_sheet(folder: Path, text: str, progress: Progress | None = None) -> dict[str, Any]:
    """Chords pasted from a song sheet, aligned to the song."""
    progress = progress or Progress()
    sheet = parse_sheet(text)
    if not sheet:
        raise ValueError("nel testo non ci sono accordi riconoscibili")
    progress.update(0.1)
    harmonic, source = _load_mono(folder)
    progress.update(0.3)
    chords, key = align_sheet(harmonic, sheet, *_beats(folder))
    chords["source"] = source
    chords["sheet_chords"] = len(sheet)
    _keep_recognised(folder, chords)
    _store(folder, chords, key, model_id("testo"))
    progress.update(1.0)
    log.info("accordi di %s dal testo: %d accordi letti", folder.name, len(sheet))
    return {"chords": chords, "key": key}


def import_lab(folder: Path, text: str) -> dict[str, Any]:
    """A timed chord file (.lab) used as it is; key and A4 measured on the audio."""
    rows = parse_lab(text)
    if not rows:
        raise ValueError("il file non contiene righe 'inizio fine accordo'")
    harmonic, source = _load_mono(folder)
    f = Features(harmonic, *_beats(folder))
    segs = [chord_dict(s, e, r, q, b, flats=True) for s, e, r, q, b in rows]
    segs = [s for s in merge(segs) if s["start"] < f.duration]
    if segs:
        segs[-1]["end"] = min(segs[-1]["end"], round(f.duration, 3))
    key = f.key(segs)
    chords = _section(relabel(segs, key), "lab")
    chords["source"] = source
    _keep_recognised(folder, chords)
    _store(folder, chords, key, model_id("lab"))
    return {"chords": chords, "key": key}


def _keep_recognised(folder: Path, section: dict[str, Any]) -> None:
    """Chords from the user replace the recognised ones: those are kept in ``auto`` so
    that "Torna agli accordi riconosciuti" can bring them back."""
    current = (read_analysis(folder) or {}).get("chords") or {}
    if current.get("method") in METHODS and not current.get("edited"):
        section["auto"] = {"segments": current["segments"], "method": current["method"]}
    elif current.get("auto", {}).get("method") in METHODS:
        section["auto"] = current["auto"]


def save_edits(folder: Path, segments: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Manual corrections: the new segments replace the current ones; the automatic
    ones are kept (once) in ``auto`` so that they can be restored."""
    data = read_analysis(folder) or {}
    current, key = data.get("chords"), data.get("key")
    if not current or not key:
        raise ValueError("il brano non ha ancora accordi da correggere")
    clean = _validate(segments)
    section = dict(current)
    if not current.get("edited"):
        section["auto"] = {"segments": current["segments"], "method": current.get("method")}
    section["segments"] = relabel(clean, key)
    section["edited"] = True
    write_sections(folder, {"chords": (section, data["models"].get("chords", "manuale"))})
    return section


def restore_auto(folder: Path) -> dict[str, Any]:
    """Drops the manual corrections and goes back to the automatic chords."""
    data = read_analysis(folder) or {}
    current = data.get("chords")
    if not current or not current.get("auto"):
        raise ValueError("non ci sono correzioni da annullare")
    auto = current["auto"]
    drop = {"auto", "sheet_chords", "sheet_shift"}
    section = {k: v for k, v in current.items() if k not in drop}
    section["segments"] = auto["segments"]
    section["edited"] = False
    model = data["models"].get("chords", "")
    if auto.get("method"):
        section["method"] = auto["method"]
        model = model_id(auto["method"])
    write_sections(folder, {"chords": (section, model)})
    return section


def _validate(segments: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for s in sorted(segments, key=lambda s: float(s["start"])):
        root = s.get("root")
        quality = s.get("quality")
        bass = s.get("bass")
        if root is not None:
            root = int(root) % 12
            if quality not in QUALITIES:
                raise ValueError(f"tipo di accordo sconosciuto: {quality}")
            bass = None if bass is None else int(bass) % 12
        start, end = float(s["start"]), float(s["end"])
        if not (np.isfinite(start) and np.isfinite(end)) or end <= start:
            raise ValueError("segmento non valido")
        out.append(chord_dict(start, end, root, quality, bass, flats=True))
    for a, b in zip(out, out[1:], strict=False):
        if b["start"] < a["end"] - 1e-3:
            raise ValueError("segmenti sovrapposti")
    return merge(out)
