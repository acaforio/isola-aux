from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

sys.path.insert(0, str(Path(__file__).resolve().parent / "fixtures"))

from genera import render  # noqa: E402
from isola_aux import ffmpeg  # noqa: E402
from isola_aux.paths import PROJECT_ROOT, Paths  # noqa: E402


@pytest.fixture
def paths(tmp_path: Path) -> Paths:
    return Paths(
        data=tmp_path / "data",
        logs=tmp_path / "logs",
        temp=tmp_path / "temp",
        exports=tmp_path / "export",
        cache=tmp_path / "cache",
    ).ensure()


@pytest.fixture(scope="session")
def synth(tmp_path_factory) -> tuple[np.ndarray, dict]:
    return render(6.0)


@pytest.fixture
def wav_file(tmp_path: Path, synth) -> Path:
    audio, _ = synth
    path = tmp_path / "Artista Prova - Brano Prova.wav"
    sf.write(path, audio, 44100)
    return path


def maker_ffmpeg() -> str:
    """The full FFmpeg of development (tools/ffmpeg, setup.ps1), able to *create* every test
    file (test sources, H.264, WMA...). The app's own FFmpeg (LGPL, only what the app
    needs) reads them, as it reads the user's files."""
    full = PROJECT_ROOT / "tools" / "ffmpeg" / "bin" / "ffmpeg.exe"
    return str(full) if full.is_file() else ffmpeg._find("ffmpeg")


def run_ffmpeg(*args: str) -> None:
    subprocess.run([maker_ffmpeg(), "-v", "error", "-y", *args], check=True)


@pytest.fixture
def mp4_file(tmp_path: Path, wav_file: Path) -> Path:
    out = tmp_path / "video prova.mp4"
    run_ffmpeg(
        "-f", "lavfi", "-i", "color=c=black:s=64x64:d=6",
        "-i", str(wav_file), "-shortest", "-c:v", "libx264", "-c:a", "aac", str(out),
    )  # fmt: skip
    return out
