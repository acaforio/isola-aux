"""Export "as I hear it": the mixer, tempo, key, metronome and count-in rendered to files.

Chain for one song (see DECISIONI, Phase 9):
    stems x gains (mute/solo/volume/pan) x master -> ONE Signalsmith Stretch on the sum
    (python-stretch: tempo + semitones, the library of the live preview) -> metronome
    clicks and count-in added at the rescaled times (t / rate) with their own sound ->
    peak guard -> ffmpeg encoder (MP3, M4A, WAV, FLAC, OGG; 44.1 or 48 kHz).

The UI computes the gains, the click list and the count-in with the same tested
functions that drive the audio engine, and sends them here (``SongSpec``). "Tracce" mode
writes every audible track to its own file instead (each stretched on its own), all with
the same start and length.

Every file is written to the temp folder first and moved to the destination when it is
complete: a cancelled export leaves no half-written files.
"""

from __future__ import annotations

import logging
import multiprocessing
import re
import shutil
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import python_stretch
import soundfile as sf

from .. import ffmpeg
from ..progress import Progress
from ..song import STEM_LABELS_IT, STEMS, read_meta

log = logging.getLogger(__name__)

SR = ffmpeg.SAMPLE_RATE
SAMPLE_RATES = (44100, 48000)
# extension and ffmpeg encoder options
FORMATS: dict[str, tuple[str, list[str]]] = {
    "mp3": (".mp3", ["-c:a", "libmp3lame", "-b:a", "320k"]),
    "m4a": (".m4a", ["-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart"]),
    "wav": (".wav", ["-c:a", "pcm_s16le"]),
    "flac": (".flac", ["-c:a", "flac"]),
    "ogg": (".ogg", ["-c:a", "libvorbis", "-q:a", "6"]),
}
MODES = ("mix", "tracce")
CLICK_SOUNDS = ("woodblock", "click", "beep", "cowbell")
# click kinds (same numbers as ui/src/lib/metronome.ts)
KIND_BEAT, KIND_ACCENT, KIND_SUB = 0, 1, 2
SUB_GAIN = 0.55  # subdivision clicks are softer (engine-core.ts)
CLICK_LABEL = "Metronomo"
PEAK_LIMIT = 0.999
MAX_NAME = 120
# seconds of stretch work per second of audio (progress estimate; i5-7600K: ~0.03)
STRETCH_SPEED = 0.035
# longer audio is stretched in a child process (progress and cancel while it works)
INPROCESS_MAX_SEC = 30.0


class ExportError(ValueError):
    """User-facing error (message in Italian)."""


# ------------------------------------------------------------------ request
@dataclass
class Gain:
    left: float
    right: float


@dataclass
class ClickSpec:
    """Metronome clicks: song times (seconds), kinds (KIND_*) and the track gains."""

    times: list[float]
    kinds: list[int]
    left: float
    right: float


@dataclass
class CountInSpec:
    """One bar of clicks before the song (lib/metronome.ts ``countInAt``)."""

    beats: int
    interval: float  # seconds of the song
    offset: float  # from the start to the song's next beat
    gain: float


@dataclass
class SongSpec:
    song_id: str
    # audible stems only, with their final L/R gains (mute, solo, volume, pan)
    tracks: dict[str, Gain]
    master: float = 1.0
    rate: float = 1.0
    # total shift for the stretch: user semitones + retuning (tempo.ts totalSemitones)
    semitones: float = 0.0
    # for the file name only: the user's semitones and the chosen A4 (None = the song's)
    pitch: int = 0
    tuning_hz: float | None = None
    start: float = 0.0
    end: float | None = None
    click: ClickSpec | None = None
    count_in: CountInSpec | None = None
    sound: str = "woodblock"


@dataclass
class ExportSpec:
    songs: list[SongSpec]
    folder: Path
    mode: str = "mix"
    fmt: str = "mp3"
    sample_rate: int = 44100
    # a playlist: own folder, numbered files
    playlist: str | None = None
    outputs: list[Path] = field(default_factory=list)


def validate(spec: ExportSpec) -> None:
    if spec.mode not in MODES:
        raise ExportError(f"modo di export sconosciuto: {spec.mode}")
    if spec.fmt not in FORMATS:
        raise ExportError(f"formato non supportato: {spec.fmt}")
    if spec.sample_rate not in SAMPLE_RATES:
        raise ExportError(f"frequenza non supportata: {spec.sample_rate}")
    if not spec.songs:
        raise ExportError("nessun brano da esportare")
    if not spec.folder.is_absolute():
        raise ExportError("la cartella di destinazione non è valida")
    for s in spec.songs:
        if not 0.25 <= s.rate <= 4:
            raise ExportError("tempo fuori dai limiti")
        if abs(s.semitones) > 24:
            raise ExportError("tonalità fuori dai limiti")
        if s.sound not in CLICK_SOUNDS:
            raise ExportError(f"suono del metronomo sconosciuto: {s.sound}")
        if any(t not in STEMS for t in s.tracks):
            raise ExportError("traccia sconosciuta")
        if not s.tracks and not s.click and not s.count_in:
            raise ExportError("tutte le tracce sono mute: non c'è niente da esportare")


# ------------------------------------------------------------------ names
_BAD_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_RESERVED = {"con", "prn", "aux", "nul"} | {f"{p}{i}" for p in ("com", "lpt") for i in range(10)}


def safe_name(text: str, fallback: str = "senza titolo") -> str:
    """A file or folder name that Windows accepts."""
    name = " ".join(_BAD_CHARS.sub(" ", text).split()).strip(" .")[:MAX_NAME].strip(" .")
    if not name:
        name = fallback
    if name.split(".")[0].lower() in _RESERVED:
        name = f"_{name}"
    return name


def _clock(seconds: float) -> str:
    s = int(round(seconds))
    return f"{s // 60}.{s % 60:02d}"


def song_label(meta: dict, spec: SongSpec) -> str:
    """'Artist - Title (80%, +2, La 432 Hz)': tempo, key and tuning only when changed."""
    title = (meta.get("title") or "").strip() or spec.song_id
    artist = (meta.get("artist") or "").strip()
    base = f"{artist} - {title}" if artist else title
    tags = []
    if abs(spec.rate - 1) > 1e-6:
        tags.append(f"{round(spec.rate * 100)}%")
    if spec.pitch:
        tags.append(f"{spec.pitch:+d}")
    if spec.tuning_hz:
        hz = round(spec.tuning_hz, 1)
        tags.append(f"La {int(hz) if hz.is_integer() else str(hz).replace('.', ',')} Hz")
    duration = float(meta.get("duration") or 0)
    if spec.start > 0.01 or (spec.end is not None and spec.end < duration - 0.01):
        end = spec.end if spec.end is not None else duration
        tags.append(f"tratto {_clock(spec.start)}-{_clock(end)}")
    return safe_name(f"{base} ({', '.join(tags)})" if tags else base)


def unique_path(path: Path) -> Path:
    """``path``, or ``name (2)``, ``name (3)``… when it already exists."""
    if not path.exists():
        return path
    for n in range(2, 1000):
        candidate = path.with_name(f"{path.stem} ({n}){path.suffix}")
        if not candidate.exists():
            return candidate
    raise ExportError("troppi file con lo stesso nome nella cartella")


# ------------------------------------------------------------------ click sounds
def _lcg(seed: int, n: int) -> np.ndarray:
    """Same deterministic noise as clicks.ts (32-bit LCG)."""
    out = np.empty(n)
    s = seed & 0xFFFFFFFF
    for i in range(n):
        s = (s * 1664525 + 1013904223) & 0xFFFFFFFF
        out[i] = s / 2147483648 - 1
    return out


def render_click(sound: str, sr: int = SR) -> tuple[np.ndarray, np.ndarray]:
    """Normal and accent click samples: a port of ui/src/audio/clicks.ts ``renderClick``."""
    tau = 2 * np.pi
    length = {"woodblock": 0.07, "click": 0.02, "beep": 0.06, "cowbell": 0.16}[sound]
    n = int(np.ceil(length * sr))
    t = np.arange(n) / sr
    noise = _lcg(7, 2 * n) if sound == "click" else None

    def voice(accent: bool) -> np.ndarray:
        if sound == "woodblock":
            f = 1500 if accent else 1100
            return np.exp(-t / 0.011) * (np.sin(tau * f * t) + 0.35 * np.sin(tau * f * 2.7 * t))
        if sound == "click":
            rnd = noise[n:] if accent else noise[:n]
            f = 4200 if accent else 3000
            return np.exp(-t / 0.0022) * (0.6 * rnd + np.sin(tau * f * t))
        if sound == "beep":
            env = np.maximum(0, np.minimum(np.minimum(1, t / 0.002), (0.06 - t) / 0.01))
            return env * np.sin(tau * (1320 if accent else 880) * t)
        k = 1.26 if accent else 1.0
        env = np.exp(-t / 0.045) * np.minimum(1, t / 0.001)

        def sq(f: float) -> np.ndarray:
            return np.sin(tau * f * t) + np.sin(3 * tau * f * t) / 3 + np.sin(5 * tau * f * t) / 5

        return env * 0.5 * (sq(545 * k) + sq(815 * k))

    def render(accent: bool, peak: float) -> np.ndarray:
        v = voice(accent)
        m = float(np.abs(v).max())
        out = v * (peak / m if m > 0 else 0.0)
        tail = min(n, round(0.002 * sr))
        out[n - tail :] *= (np.arange(tail) / tail)[::-1]
        return out.astype(np.float32)

    return render(False, 0.45), render(True, 0.65)


# ------------------------------------------------------------------ audio steps
def read_stem(folder: Path, stem: str, start: float, end: float | None) -> np.ndarray:
    a = int(round(start * SR))
    b = int(round(end * SR)) if end is not None else None
    data, _ = sf.read(folder / "stems" / f"{stem}.flac", start=a, stop=b, dtype="float32")
    if data.ndim == 1:
        data = np.stack([data, data], axis=1)
    return data


def _stretch_now(audio: np.ndarray, rate: float, semitones: float) -> np.ndarray:
    st = python_stretch.Signalsmith.Stretch()
    st.preset(2, SR)  # the preset of the live preview
    st.setTransposeSemitones(float(semitones))
    st.setTimeFactor(float(rate))
    return st.process(np.ascontiguousarray(audio.T, dtype=np.float32)).T


def _stretch_files(src: str, dst: str, rate: float, semitones: float) -> None:
    """Child process: the stretch of a long song (see ``stretch``)."""
    np.save(dst, _stretch_now(np.load(src), rate, semitones))


def _stretch_child(
    audio: np.ndarray, rate: float, semitones: float, temp: Path, progress
) -> np.ndarray:
    tag = uuid.uuid4().hex[:8]
    src, dst = temp / f"stretch-{tag}.in.npy", temp / f"stretch-{tag}.out.npy"
    proc = None
    try:
        np.save(src, audio)
        proc = multiprocessing.get_context("spawn").Process(
            target=_stretch_files, args=(str(src), str(dst), rate, semitones), daemon=True
        )
        proc.start()
        estimate = 1.0 + STRETCH_SPEED * len(audio) / SR
        began = time.monotonic()
        while proc.is_alive():
            proc.join(0.25)
            if progress is not None:  # raises Cancelled when the user cancels
                progress.update(min(0.97, (time.monotonic() - began) / estimate))
        if proc.exitcode != 0 or not dst.is_file():
            raise ExportError("tempo e tonalità non riusciti (vedi logs)")
        return np.load(dst)
    finally:
        if proc is not None and proc.is_alive():
            proc.terminate()
            proc.join(5)
        src.unlink(missing_ok=True)
        dst.unlink(missing_ok=True)


def stretch(
    audio: np.ndarray,
    rate: float,
    semitones: float,
    progress=None,
    temp: Path | None = None,
    inprocess_max: float = INPROCESS_MAX_SEC,
) -> np.ndarray:
    """Tempo and key with Signalsmith Stretch (the library of the live preview).
    Length = input / rate; timing kept within a millisecond (see DECISIONI).

    The library holds the Python lock while it works and cannot run in pieces (the
    output would change), so audio longer than ``inprocess_max`` seconds is stretched in
    a child process: the progress keeps moving and a cancel stops it at once."""
    if abs(rate - 1) < 1e-6 and abs(semitones) < 1e-6:
        return audio
    want = int(round(len(audio) / rate))
    if temp is not None and len(audio) / SR > inprocess_max:
        out = _stretch_child(audio, rate, semitones, temp, progress)
    else:
        out = _stretch_now(audio, rate, semitones)
    if len(out) < want:
        out = np.concatenate([out, np.zeros((want - len(out), 2), np.float32)])
    if progress is not None:
        progress.update(1.0)
    return np.ascontiguousarray(out[:want], dtype=np.float32)


def _place(target: np.ndarray, pos: int, sample: np.ndarray, gl: float, gr: float) -> None:
    if pos >= len(target) or pos + len(sample) <= 0:
        return
    s = sample[max(0, -pos) :]
    pos = max(0, pos)
    s = s[: len(target) - pos]
    target[pos : pos + len(s), 0] += s * gl
    target[pos : pos + len(s), 1] += s * gr


def count_in_frames(spec: SongSpec) -> int:
    c = spec.count_in
    if not c or c.beats <= 0 or not 0.05 < c.interval < 5:
        return 0
    offset = min(max(0.0, c.offset), c.interval * 0.999)
    return int(round((c.beats * c.interval - offset) / spec.rate * SR))


def click_track(spec: SongSpec, frames: int, lead: int) -> np.ndarray:
    """Count-in and metronome clicks on an output of ``lead + frames`` frames."""
    out = np.zeros((lead + frames, 2), np.float32)
    normal, accent = render_click(spec.sound)
    m = spec.master
    if lead and spec.count_in:
        c = spec.count_in
        for k in range(c.beats):
            pos = int(round(k * c.interval / spec.rate * SR))
            if pos < lead:
                _place(out, pos, accent if k == 0 else normal, c.gain * m, c.gain * m)
    if spec.click:
        ck = spec.click
        end = spec.end if spec.end is not None else float("inf")
        for t, kind in zip(ck.times, ck.kinds, strict=False):
            if t < spec.start - 1e-6 or t >= end:
                continue
            pos = lead + int(round((t - spec.start) / spec.rate * SR))
            g = SUB_GAIN if kind == KIND_SUB else 1.0
            sample = accent if kind == KIND_ACCENT else normal
            _place(out, pos, sample, ck.left * g * m, ck.right * g * m)
    return out


def guard_peak(audio: np.ndarray, name: str) -> np.ndarray:
    peak = float(np.abs(audio).max()) if len(audio) else 0.0
    if peak > PEAK_LIMIT:
        log.info("export %s: picco %.2f, abbassato di %.1f dB", name, peak, 20 * np.log10(peak))
        audio *= PEAK_LIMIT / peak
    return audio


Sink = Callable[[str, np.ndarray, "_Sub"], None]


def render_song(
    folder: Path, spec: SongSpec, mode: str, progress: Progress, sink: Sink, temp: Path
) -> None:
    """Render the files of one song and hand each to ``sink(track label, audio, progress)``
    ("" for the mix), which encodes it. ``progress`` is the song's step (0..1 of it)."""
    lead = count_in_frames(spec)
    stems = [s for s in STEMS if s in spec.tracks]
    jobs: list[tuple[str, list[str]]] = (
        [("", stems)] if mode == "mix" else [(STEM_LABELS_IT[s], [s]) for s in stems]
    )
    has_clicks = bool(spec.click) or lead > 0
    parts = max(1, len(jobs) + (1 if mode == "tracce" and has_clicks else 0))
    frames = None
    sub = _Sub(progress)

    def part(j: int, a: float, b: float) -> _Sub:
        return sub.range((j + a) / parts, (j + b) / parts)

    for j, (label, names) in enumerate(jobs):
        part(j, 0.0, 0.1)
        mix = None
        for i, s in enumerate(names):
            data = read_stem(folder, s, spec.start, spec.end)
            g = spec.tracks[s]
            data[:, 0] *= g.left * spec.master
            data[:, 1] *= g.right * spec.master
            if mix is None:
                mix = data
            else:
                n = max(len(mix), len(data))
                if len(mix) < n:
                    mix = np.concatenate([mix, np.zeros((n - len(mix), 2), np.float32)])
                mix[: len(data)] += data
            sub.update((i + 1) / len(names))
        if mix is None:
            break
        out = stretch(mix, spec.rate, spec.semitones, part(j, 0.1, 0.75), temp)
        del mix
        frames = len(out)
        if lead:
            out = np.concatenate([np.zeros((lead, 2), np.float32), out])
        if mode == "mix" and has_clicks:
            out += click_track(spec, frames, lead)
        sink(label, out, part(j, 0.75, 1.0))
    if frames is None:  # nothing but the metronome
        end = spec.end if spec.end is not None else float(read_meta(folder).get("duration") or 0)
        frames = int(round(max(0.0, end - spec.start) / spec.rate * SR))
    if (mode == "mix" and not stems) or (mode == "tracce" and has_clicks):
        sink(
            "" if mode == "mix" else CLICK_LABEL,
            click_track(spec, frames, lead),
            part(parts - 1, 0.5, 1.0),
        )


class _Sub:
    """Maps 0..1 of a part into a sub-range of a Progress step's local range."""

    def __init__(self, progress: Progress) -> None:
        self.p = progress
        self.a, self.b = 0.0, 1.0

    def range(self, a: float, b: float) -> _Sub:
        self.a, self.b = a, b
        self.update(0.0)
        return self

    def update(self, local: float) -> None:
        self.p.update(self.a + (self.b - self.a) * min(max(local, 0.0), 1.0))


# ------------------------------------------------------------------ whole export
def run(spec: ExportSpec, songs_dir: Path, temp: Path, progress: Progress) -> Path:
    """Render and encode every song. Returns the file or folder to show to the user."""
    validate(spec)
    temp.mkdir(parents=True, exist_ok=True)
    ext, codec = FORMATS[spec.fmt]
    total = len(spec.songs)
    many = spec.playlist is not None
    if many:
        root = unique_path(spec.folder / safe_name(spec.playlist or "", "playlist"))
        result = root
    else:
        root = spec.folder
        result = None
    pending: list[tuple[Path, Path]] = []  # (temp file, destination) moved at the end
    try:
        for n, song in enumerate(spec.songs):
            folder = songs_dir / song.song_id
            meta = read_meta(folder)
            label = song_label(meta, song)
            if many:
                label = safe_name(f"{n + 1:02d} - {label}")
            where = f"Brano {n + 1} di {total}: " if many else ""
            progress.step(f"{where}{meta.get('title') or song.song_id}", n / total, (n + 1) / total)
            dest: Path | None = None  # the mix file, or
            out_dir: Path | None = None  # the folder of the single tracks
            if spec.mode == "mix":
                dest = root / f"{label}{ext}"
                if not many:
                    dest = unique_path(dest)
                    result = dest
            else:
                out_dir = root / label
                if not many:
                    out_dir = unique_path(out_dir)
                    result = out_dir

            def sink(
                track: str,
                audio: np.ndarray,
                part: _Sub,
                meta=meta,
                label=label,
                dest=dest,
                out_dir=out_dir,
            ) -> None:
                audio = guard_peak(audio, f"{label} - {track}" if track else label)
                tmp = temp / f"export-{uuid.uuid4().hex[:8]}{ext}"
                tags = {
                    "title": f"{meta.get('title') or label}" + (f" ({track})" if track else ""),
                    "artist": meta.get("artist") or "",
                }
                target = dest if out_dir is None else out_dir / f"{safe_name(track)}{ext}"
                # listed first: the temp file goes away even if the encoding is cancelled
                pending.append((tmp, target))
                ffmpeg.encode(audio, tmp, codec, spec.sample_rate, tags, temp, part)

            render_song(folder, song, spec.mode, progress, sink, temp)
        progress.step("salvataggio", 1.0, 1.0)
        for tmp, target in pending:
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(tmp, target)
            spec.outputs.append(target)
        pending.clear()
    finally:
        for tmp, _ in pending:
            tmp.unlink(missing_ok=True)
    log.info(
        "export %s (%s, %s, %d Hz, %d brani) -> %s",
        spec.mode,
        spec.fmt,
        "playlist" if many else "brano",
        spec.sample_rate,
        total,
        result,
    )
    assert result is not None
    return result
