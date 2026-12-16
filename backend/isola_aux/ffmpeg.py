"""Thin wrappers around the project's ffmpeg/ffprobe (decode, probe, cover extraction)."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import numpy as np

from .paths import PROJECT_ROOT

SAMPLE_RATE = 44100
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class FFmpegError(RuntimeError):
    pass


def _find(tool: str) -> str:
    env = os.environ.get(f"ISOLA_{tool.upper()}")
    if env and Path(env).is_file():
        return env
    # development: the LGPL build of the packages (scripts/build-ffmpeg.ps1), else the
    # ready-made one downloaded by setup.ps1
    for folder in ("ffmpeg-lgpl", "ffmpeg"):
        local = PROJECT_ROOT / "tools" / folder / "bin" / f"{tool}.exe"
        if local.is_file():
            return str(local)
    found = shutil.which(tool)
    if found:
        return found
    raise FFmpegError(f"{tool} non trovato: eseguire scripts/setup.ps1")


def _run(args: list[str]) -> bytes:
    proc = subprocess.run(args, capture_output=True, creationflags=_NO_WINDOW)
    if proc.returncode != 0:
        msg = proc.stderr.decode(errors="replace").strip().splitlines()
        raise FFmpegError(msg[-1] if msg else f"ffmpeg exit {proc.returncode}")
    return proc.stdout


def probe(path: Path) -> dict:
    """Return duration, whether audio exists, and lowercase tags."""
    out = _run(
        [
            _find("ffprobe"),
            "-v",
            "error",
            "-show_entries",
            "format=duration:format_tags:stream=codec_type,codec_name",
            "-of",
            "json",
            str(path),
        ]
    )
    info = json.loads(out or b"{}")
    fmt = info.get("format", {})
    streams = info.get("streams", [])
    tags = {k.lower(): v for k, v in (fmt.get("tags") or {}).items()}
    return {
        "duration": float(fmt.get("duration") or 0.0),
        "has_audio": any(s.get("codec_type") == "audio" for s in streams),
        "has_cover": any(
            s.get("codec_type") == "video" and s.get("codec_name") in {"mjpeg", "png"}
            for s in streams
        ),
        "tags": tags,
    }


def decode(path: Path, seconds: float | None = None) -> np.ndarray:
    """Decode any audio/video file to float32 stereo at 44.1 kHz, shape (n, 2)."""
    args = [_find("ffmpeg"), "-v", "error", "-nostdin", "-i", str(path), "-vn"]
    if seconds:
        args += ["-t", str(seconds)]
    args += ["-f", "f32le", "-ac", "2", "-ar", str(SAMPLE_RATE), "-"]
    raw = _run(args)
    if not raw:
        raise FFmpegError("nessun audio decodificato")
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).copy()


def extract_cover(path: Path, dest: Path) -> bool:
    """Save the embedded cover art (if any) as JPEG. Returns True on success."""
    try:
        _run(
            [
                _find("ffmpeg"),
                "-v",
                "error",
                "-nostdin",
                "-y",
                "-i",
                str(path),
                "-an",
                "-frames:v",
                "1",
                "-vf",
                "scale='min(512,iw)':-2",
                str(dest),
            ]
        )
    except FFmpegError:
        return False
    return dest.is_file() and dest.stat().st_size > 0


def run_progress(args: list[str], out_seconds: float, progress=None) -> None:
    """Run ffmpeg (``args`` after the executable) reporting 0..1 on ``progress.update`` from
    its ``-progress`` output. A cancelled job (``Cancelled`` raised by the update) stops
    ffmpeg at once."""
    cmd = [_find("ffmpeg"), "-v", "error", "-nostdin", "-y", "-progress", "pipe:1", "-nostats"]
    # stderr only carries errors ("-v error"): a few lines, read once stdout is done
    proc = subprocess.Popen(
        [*cmd, *args],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        creationflags=_NO_WINDOW,
    )
    try:
        assert proc.stdout is not None and proc.stderr is not None
        for line in proc.stdout:
            key, _, value = line.decode(errors="replace").strip().partition("=")
            if key == "out_time_us" and progress is not None and out_seconds > 0:
                try:
                    fraction = int(value) / 1e6 / out_seconds
                except ValueError:
                    continue
                progress.update(fraction)
        err = proc.stderr.read()
        code = proc.wait()
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
    if code != 0:
        msg = err.decode(errors="replace").strip().splitlines()
        raise FFmpegError(msg[-1] if msg else f"ffmpeg exit {code}")
    if progress is not None:
        progress.update(1.0)


def encode(
    audio: np.ndarray,
    dest: Path,
    codec: list[str],
    sample_rate: int,
    tags: dict[str, str],
    temp: Path,
    progress=None,
) -> None:
    """Encode float32 stereo at 44.1 kHz to ``dest`` (format from the codec options)."""
    raw = temp / f"{dest.stem}.f32"
    try:
        np.ascontiguousarray(audio, dtype=np.float32).tofile(raw)
        args = ["-f", "f32le", "-ac", "2", "-ar", str(SAMPLE_RATE), "-i", str(raw)]
        if sample_rate != SAMPLE_RATE:
            args += ["-ar", str(sample_rate)]
        for k, v in tags.items():
            if v:
                args += ["-metadata", f"{k}={v}"]
        run_progress([*args, *codec, str(dest)], len(audio) / SAMPLE_RATE, progress)
    finally:
        raw.unlink(missing_ok=True)
