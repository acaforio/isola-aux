"""The FFmpeg shipped with the app (LGPL, built by scripts/build-ffmpeg.ps1): license,
no traces of this PC, and every format the app imports, exports or extracts covers from.
The test files are made by the full development FFmpeg (conftest.maker_ffmpeg)."""

from __future__ import annotations

import subprocess
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf
from conftest import maker_ffmpeg, run_ffmpeg
from isola_aux import ffmpeg
from isola_aux.paths import PROJECT_ROOT
from isola_aux.pipeline import export, importa

LGPL = PROJECT_ROOT / "tools" / "ffmpeg-lgpl" / "bin"
MAKER = PROJECT_ROOT / "tools" / "ffmpeg" / "bin" / "ffmpeg.exe"

pytestmark = [
    pytest.mark.skipif(
        not (LGPL / "ffmpeg.exe").is_file(),
        reason="FFmpeg LGPL non compilato (scripts/build-ffmpeg.ps1)",
    ),
    pytest.mark.skipif(not MAKER.is_file(), reason="manca l'FFmpeg di sviluppo (setup.ps1)"),
]


@pytest.fixture(autouse=True)
def use_lgpl(monkeypatch):
    """The app's code runs with the LGPL build, as in the packages."""
    monkeypatch.setenv("ISOLA_FFMPEG", str(LGPL / "ffmpeg.exe"))
    monkeypatch.setenv("ISOLA_FFPROBE", str(LGPL / "ffprobe.exe"))


def _out(*args: str) -> str:
    proc = subprocess.run(
        [str(LGPL / "ffmpeg.exe"), "-hide_banner", *args], capture_output=True, check=True
    )
    return proc.stdout.decode(errors="replace") + proc.stderr.decode(errors="replace")


def test_it_is_the_lgpl_build_without_gpl_or_nonfree_parts():
    assert ffmpeg._find("ffmpeg") == str(LGPL / "ffmpeg.exe")
    assert "GNU Lesser General Public" in _out("-L")
    conf = _out("-buildconf")
    assert "--enable-libmp3lame" in conf and "--enable-libvorbis" in conf
    for forbidden in ("--enable-gpl", "--enable-nonfree", "--enable-version3"):
        assert forbidden not in conf


def test_no_traces_of_this_pc_in_the_programs():
    root = str(PROJECT_ROOT)
    needles = {root.lower(), root.replace("\\", "/").lower(), Path.home().name.lower()}
    for exe in ("ffmpeg.exe", "ffprobe.exe"):
        data = (LGPL / exe).read_bytes().lower()
        for n in needles:
            assert n.encode() not in data, (exe, n)


def _sine(tmp_path: Path) -> Path:
    t = np.arange(int(44100 * 3)) / 44100
    tone = 0.3 * np.sin(2 * np.pi * 440 * t)
    path = tmp_path / "sine.wav"
    sf.write(path, np.stack([tone, tone], 1).astype(np.float32), 44100)
    return path


VIDEO = ["-f", "lavfi", "-i", "color=c=navy:s=96x64:d=3"]
# extension -> options of the development FFmpeg that make such a file (audio from sine.wav)
FORMATS = {
    "mp3": ["-c:a", "libmp3lame"],
    "wav": ["-c:a", "pcm_s24le"],
    "flac": ["-c:a", "flac"],
    "m4a": ["-c:a", "aac"],
    "aac": ["-c:a", "aac"],
    "ogg": ["-c:a", "libvorbis"],
    "opus": ["-c:a", "libopus"],
    "wma": ["-c:a", "wmav2"],
    "aif": ["-c:a", "pcm_s16be"],
    "aiff": ["-c:a", "pcm_s16be"],
    "mp4": [*VIDEO, "-c:v", "libx264", "-c:a", "aac", "-shortest"],
    "m4v": [*VIDEO, "-c:v", "libx264", "-c:a", "aac", "-shortest", "-f", "mp4"],
    "mov": [*VIDEO, "-c:v", "libx264", "-c:a", "alac", "-shortest"],
    "mkv": [*VIDEO, "-c:v", "libx264", "-c:a", "ac3", "-shortest"],
    "webm": [*VIDEO, "-c:v", "libvpx-vp9", "-c:a", "libopus", "-shortest"],
    "avi": [*VIDEO, "-c:v", "mpeg4", "-c:a", "libmp3lame", "-shortest"],
    "wmv": [*VIDEO, "-c:v", "wmv2", "-c:a", "wmav2", "-shortest"],
}


def test_the_format_list_covers_every_imported_extension():
    assert {f".{e}" for e in FORMATS} == importa.AUDIO_EXT | importa.VIDEO_EXT


@pytest.mark.parametrize("ext", sorted(FORMATS))
def test_every_imported_format_decodes(tmp_path, ext):
    src = tmp_path / f"brano.{ext}"
    opts = FORMATS[ext]
    video_first = opts[:1] == ["-f"]
    inputs = (
        [*opts[:4], "-i", str(_sine(tmp_path))] if video_first else ["-i", str(_sine(tmp_path))]
    )
    run_ffmpeg(*inputs, *(opts[4:] if video_first else opts), str(src))
    info = ffmpeg.probe(src)
    assert info["has_audio"]
    audio = ffmpeg.decode(src)
    assert audio.shape[1] == 2
    assert abs(len(audio) / ffmpeg.SAMPLE_RATE - 3.0) < 0.15, ext
    # the 440 Hz tone is there (not silence, not noise)
    mid = audio[len(audio) // 3 : len(audio) // 3 + 44100, 0]
    spectrum = np.abs(np.fft.rfft(mid))
    assert abs(np.argmax(spectrum) - 440) <= 2, ext


@pytest.mark.parametrize("fmt", sorted(export.FORMATS))
@pytest.mark.parametrize("rate", [44100, 48000])
def test_every_export_format_encodes(tmp_path, fmt, rate):
    t = np.arange(44100 * 2) / 44100
    tone = (0.3 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)
    ext, codec = export.FORMATS[fmt]
    dest = tmp_path / f"export{ext}"
    ffmpeg.encode(np.stack([tone, tone], 1), dest, codec, rate, {"title": "Prova"}, tmp_path)
    assert dest.stat().st_size > 1000
    probe = subprocess.run(
        [str(LGPL / "ffprobe.exe"), "-v", "error", "-show_entries", "stream=sample_rate",
         "-of", "csv=p=0", str(dest)],
        capture_output=True, check=True, text=True,
    )  # fmt: skip
    assert probe.stdout.strip() == str(rate)
    back = ffmpeg.decode(dest)
    assert abs(len(back) / ffmpeg.SAMPLE_RATE - 2.0) < 0.1


@pytest.mark.parametrize("ext,image", [("mp3", "jpg"), ("m4a", "png"), ("flac", "jpg")])
def test_cover_art_is_found_and_extracted(tmp_path, ext, image):
    pic = tmp_path / f"copertina.{image}"
    run_ffmpeg("-f", "lavfi", "-i", "color=c=orange:s=600x600:d=1", "-frames:v", "1", str(pic))
    src = tmp_path / f"brano.{ext}"
    codec = {"mp3": "libmp3lame", "m4a": "aac", "flac": "flac"}[ext]
    run_ffmpeg(
        "-i", str(_sine(tmp_path)), "-i", str(pic), "-map", "0:a", "-map", "1:v",
        "-c:a", codec, "-c:v", "copy" if image == "jpg" or ext != "m4a" else "png",
        "-disposition:v", "attached_pic", str(src),
    )  # fmt: skip
    assert ffmpeg.probe(src)["has_cover"]
    dest = tmp_path / "cover.jpg"
    assert ffmpeg.extract_cover(src, dest)
    w, h = (
        subprocess.run(
            [str(LGPL / "ffprobe.exe"), "-v", "error", "-show_entries", "stream=width,height",
             "-of", "csv=p=0", str(dest)],
            capture_output=True, check=True, text=True,
        ).stdout.strip().split(",")
    )  # fmt: skip
    assert (int(w), int(h)) == (512, 512)  # scaled down to 512


def test_webp_image_to_jpeg(tmp_path):
    """Video thumbnails (WebP) become JPEG covers."""
    webp = tmp_path / "miniatura.webp"
    subprocess.run(
        [maker_ffmpeg(), "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=320x180:d=1",
         "-frames:v", "1", "-c:v", "libwebp", str(webp)],
        check=True,
    )  # fmt: skip
    jpg = tmp_path / "miniatura.jpg"
    _out("-v", "error", "-i", str(webp), "-update", "1", str(jpg))
    assert jpg.stat().st_size > 0
