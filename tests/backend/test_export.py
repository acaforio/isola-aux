"""Phase 9: export (mix, single tracks, tempo/key, metronome, count-in, formats, playlist)."""

from __future__ import annotations

import threading
import time

import numpy as np
import pytest
import soundfile as sf
from brano_finto import make
from fastapi.testclient import TestClient
from isola_aux import ffmpeg
from isola_aux.api import create_app
from isola_aux.pipeline import export as ex
from isola_aux.progress import Cancelled, Progress
from isola_aux.song import STEMS, read_meta, write_meta

SR = 44100
SECONDS = 6.0
HALF = ex.Gain(0.5, 0.5)


@pytest.fixture
def song(paths):
    folder = make(paths.data, SECONDS, "prova-export", "Brano di prova")
    meta = read_meta(folder)
    meta["artist"] = "Isola Aux"
    write_meta(folder, meta)
    return folder


def spec_for(paths, songs, **kw) -> ex.ExportSpec:
    kw.setdefault("fmt", "wav")
    return ex.ExportSpec(songs=songs, folder=paths.exports, **kw)


def run(paths, spec, progress=None):
    return ex.run(spec, paths.songs, paths.temp, progress or Progress())


def stems_sum(folder, gains):
    out = None
    for s, g in gains.items():
        d, _ = sf.read(folder / "stems" / f"{s}.flac", dtype="float32")
        d = d * np.array([g.left, g.right], np.float32)
        out = d if out is None else out + d
    return out


def onsets(x: np.ndarray, thr: float = 0.05) -> list[float]:
    """Start times (s) of the clicks in an otherwise silent signal."""
    env = np.abs(x).max(axis=1) if x.ndim == 2 else np.abs(x)
    out, i = [], 0
    while i < len(env):
        if env[i] > thr:
            out.append(i / SR)
            i += int(0.1 * SR)
        else:
            i += 1
    return out


# ---------------------------------------------------------------- pieces
@pytest.mark.parametrize("sound", ex.CLICK_SOUNDS)
def test_click_sounds_like_the_ui(sound):
    normal, accent = ex.render_click(sound)
    length = {"woodblock": 0.07, "click": 0.02, "beep": 0.06, "cowbell": 0.16}[sound]
    assert len(normal) == len(accent) == int(np.ceil(length * SR))
    assert np.abs(normal).max() == pytest.approx(0.45, abs=1e-4)
    assert np.abs(accent).max() == pytest.approx(0.65, abs=1e-4)
    assert abs(normal[-1]) < 1e-3  # faded tail: no click when cut
    again, _ = ex.render_click(sound)
    assert np.array_equal(normal, again)  # deterministic


def test_names():
    assert ex.safe_name('AC/DC: "Back" <in> Black?') == "AC DC Back in Black"
    assert ex.safe_name("  ...  ") == "senza titolo"
    assert ex.safe_name("con") == "_con"
    meta = {"title": "Onda Lunga", "artist": "Marea di Prova", "duration": 260.0}
    plain = ex.SongSpec("x", {})
    assert ex.song_label(meta, plain) == "Marea di Prova - Onda Lunga"
    changed = ex.SongSpec("x", {}, rate=0.8, pitch=2, tuning_hz=432.0, start=65, end=90)
    assert ex.song_label(meta, changed) == (
        "Marea di Prova - Onda Lunga (80%, +2, La 432 Hz, tratto 1.05-1.30)"
    )
    assert ex.song_label({"title": "Solo"}, ex.SongSpec("x", {}, pitch=-3)) == "Solo (-3)"


def test_unique_path(tmp_path):
    f = tmp_path / "a.mp3"
    assert ex.unique_path(f) == f
    f.write_bytes(b"x")
    assert ex.unique_path(f).name == "a (2).mp3"
    (tmp_path / "a (2).mp3").write_bytes(b"x")
    assert ex.unique_path(f).name == "a (3).mp3"


def test_stretch_keeps_length_and_shifts_pitch(paths):
    t = np.arange(int(4 * SR)) / SR
    tone = np.stack([0.3 * np.sin(2 * np.pi * 440 * t)] * 2, axis=1).astype(np.float32)
    up = ex.stretch(tone, 1.0, 12.0)
    assert len(up) == len(tone)
    mid = up[SR : 3 * SR, 0]
    freqs = np.fft.rfftfreq(len(mid), 1 / SR)
    assert freqs[np.argmax(np.abs(np.fft.rfft(mid)))] == pytest.approx(880, abs=3)
    slow = ex.stretch(tone, 0.8, 0.0)
    assert len(slow) == round(len(tone) / 0.8)
    assert not list(paths.temp.iterdir())  # temp files removed


def _f0(x: np.ndarray, base: float) -> float:
    """Median pitch (Hz) of a harmonic tone from its 3rd harmonic (interpolated peak)."""
    m = x[SR:-SR].astype(np.float64)
    n, hop, est = 16384, 4096, []
    w = np.hanning(n)
    for i in range(0, len(m) - n, hop):
        sp = np.abs(np.fft.rfft(m[i : i + n] * w))
        b = int(base * 3 * n / SR)
        j = b - 15 + int(np.argmax(sp[b - 15 : b + 15]))
        a, c, d = np.log(sp[j - 1 : j + 2] + 1e-12)
        est.append((j + 0.5 * (a - d) / (a - 2 * c + d)) * SR / n / 3)
    return float(np.median(est))


@pytest.mark.parametrize(("rate", "semitones"), [(1, 2), (1, -3), (0.8, 0), (1.3, 0), (0.75, -2)])
def test_stretch_pitch_within_two_cents(rate, semitones):
    t = np.arange(8 * SR) / SR
    tone = sum(0.15 / k * np.sin(2 * np.pi * 220 * k * t) for k in range(1, 7))
    x = np.stack([tone, tone], axis=1).astype(np.float32)
    y = ex.stretch(x, rate, semitones)
    want = 220 * 2 ** (semitones / 12)
    assert abs(1200 * np.log2(_f0(y[:, 0], want) / want)) < 2


@pytest.mark.parametrize("rate", [0.5, 0.8, 1.25])
def test_stretch_keeps_the_beat_within_two_ms(rate):
    """Clicks are added after the stretch at t / rate: the music must be there too."""
    n = 20 * SR
    x = np.zeros((n, 2), np.float32)
    times = np.arange(1.0, 19.0, 0.5)
    tb = np.arange(int(0.02 * SR)) / SR
    burst = (np.sin(2 * np.pi * 1000 * tb) * np.exp(-tb / 0.004)).astype(np.float32)
    for tt in times:
        i = int(tt * SR)
        x[i : i + len(burst)] += burst[:, None]
    x += (0.1 * np.sin(2 * np.pi * 220 * np.arange(n) / SR)).astype(np.float32)[:, None]

    def peaks(sig, at):
        e = np.abs(np.diff(sig[:, 0]))
        return np.array(
            [
                (int((t - 0.1) * SR) + np.argmax(e[int((t - 0.1) * SR) : int((t + 0.1) * SR)])) / SR
                for t in at
            ]
        )

    ref = peaks(x, times) - times  # where the burst peaks inside itself
    got = peaks(ex.stretch(x, rate, 0.0), times / rate) - times / rate
    assert np.abs(got - ref).max() < 0.002


def test_long_audio_stretched_in_a_child_process(paths):
    t = np.arange(3 * SR) / SR
    x = np.stack([0.3 * np.sin(2 * np.pi * 330 * t)] * 2, axis=1).astype(np.float32)
    here = ex.stretch(x, 0.9, 1.0)
    seen = []
    child = ex.stretch(x, 0.9, 1.0, _Recorder(seen), paths.temp, inprocess_max=0)
    assert np.array_equal(here, child)  # same library, same result
    assert seen[-1] == 1.0
    assert not list(paths.temp.iterdir())


class _Recorder:
    def __init__(self, seen, cancel_after=None):
        self.seen, self.cancel_after = seen, cancel_after

    def update(self, v):
        self.seen.append(v)
        if self.cancel_after is not None and len(self.seen) > self.cancel_after:
            raise Cancelled()


def test_cancel_stops_the_child_process_at_once(paths):
    x = np.zeros((240 * SR, 2), np.float32)  # 4 minutes: several seconds of work
    began = time.monotonic()
    with pytest.raises(Cancelled):
        ex.stretch(x, 0.8, 0.0, _Recorder([], cancel_after=2), paths.temp, inprocess_max=0)
    assert time.monotonic() - began < 4
    assert not list(paths.temp.iterdir())


# ---------------------------------------------------------------- whole export
def test_mix_unchanged_is_the_sum_of_the_stems(paths, song):
    gains = {"vocals": HALF, "drums": ex.Gain(0.5, 0.2), "bass": HALF}
    out = run(paths, spec_for(paths, [ex.SongSpec(song.name, gains)]))
    assert out == paths.exports / "Isola Aux - Brano di prova.wav"
    got, sr = sf.read(out, dtype="float32")
    want = stems_sum(song, gains)
    assert sr == SR and got.shape == want.shape
    assert np.abs(got - want).max() < 2e-4  # 16-bit WAV
    assert not list(paths.temp.iterdir())


def test_master_and_peak_guard(paths, song):
    loud = {s: ex.Gain(3.0, 3.0) for s in STEMS}
    out = run(paths, spec_for(paths, [ex.SongSpec(song.name, loud, master=2.0)]))
    got, _ = sf.read(out, dtype="float32")
    assert np.abs(got).max() <= ex.PEAK_LIMIT + 1e-4
    assert np.abs(got).max() > 0.9  # lowered just enough, not silenced


def test_tempo_count_in_and_clicks(paths, song):
    rate = 0.5
    click = ex.ClickSpec(times=[1.0, 2.0, 3.0], kinds=[1, 0, 2], left=1.0, right=1.0)
    count = ex.CountInSpec(beats=4, interval=0.5, offset=0.0, gain=1.0)
    spec = ex.SongSpec(song.name, {}, rate=rate, click=click, count_in=count, sound="beep")
    out = run(paths, spec_for(paths, [spec]))
    got, _ = sf.read(out, dtype="float32")
    lead = 4 * 0.5 / rate  # 4 s of count-in at half speed
    assert len(got) == round((lead + SECONDS / rate) * SR)
    found = onsets(got)
    want = [0, 1, 2, 3] + [lead + t / rate for t in (1.0, 2.0, 3.0)]
    assert found == pytest.approx(want, abs=0.003)
    # accent louder than a beat, subdivision softer
    peak = [np.abs(got[int(t * SR) : int(t * SR) + 2000]).max() for t in want]
    assert peak[0] > peak[1] and peak[4] > peak[5] > peak[6]


def test_loop_region_only(paths, song):
    click = ex.ClickSpec(times=[0.5, 2.5, 3.5, 4.5], kinds=[0] * 4, left=1, right=1)
    spec = ex.SongSpec(song.name, {}, start=2.0, end=4.0, click=click)
    out = run(paths, spec_for(paths, [spec]))
    assert "tratto 0.02-0.04" in out.name
    got, _ = sf.read(out, dtype="float32")
    assert len(got) == 2 * SR
    assert onsets(got) == pytest.approx([0.5, 1.5], abs=0.003)


def test_single_tracks_same_length(paths, song):
    gains = {"vocals": HALF, "bass": HALF}
    click = ex.ClickSpec(times=[1.0], kinds=[0], left=1, right=1)
    count = ex.CountInSpec(beats=2, interval=0.5, offset=0.0, gain=1.0)
    spec = ex.SongSpec(song.name, gains, rate=1.25, click=click, count_in=count)
    out = run(paths, spec_for(paths, [spec], mode="tracce", fmt="flac"))
    assert out.is_dir() and out.name == "Isola Aux - Brano di prova (125%)"
    names = sorted(p.name for p in out.iterdir())
    assert names == ["Basso.flac", "Metronomo.flac", "Voce.flac"]
    lengths = {sf.info(p).frames for p in out.iterdir()}
    assert lengths == {round(1.0 / 1.25 * SR) + round(SECONDS / 1.25 * SR)}


@pytest.mark.parametrize("fmt", sorted(ex.FORMATS))
def test_every_format_at_48k(paths, song, fmt):
    spec = ex.SongSpec(song.name, {"bass": HALF}, rate=1.5)
    out = run(paths, spec_for(paths, [spec], fmt=fmt, sample_rate=48000))
    assert out.suffix == ex.FORMATS[fmt][0]
    info = ffmpeg.probe(out)
    assert info["has_audio"]
    assert info["duration"] == pytest.approx(SECONDS / 1.5, abs=0.08)
    if fmt != "ogg":  # Vorbis comments live in the stream, not in the container tags
        assert info["tags"].get("artist") == "Isola Aux"
    assert ffmpeg.decode(out).shape[1] == 2


def test_playlist_folder_numbered_and_unique(paths, song):
    other = make(paths.data, 3.0, "secondo", "Secondo")
    songs = [ex.SongSpec(song.name, {"bass": HALF}), ex.SongSpec(other.name, {"drums": HALF})]
    out = run(paths, spec_for(paths, songs, playlist="Rock: anni 90"))
    assert out == paths.exports / "Rock anni 90"
    assert sorted(p.name for p in out.iterdir()) == [
        "01 - Isola Aux - Brano di prova.wav",
        "02 - Isola Aux - Secondo.wav",
    ]
    again = run(paths, spec_for(paths, songs, playlist="Rock: anni 90", mode="tracce"))
    assert again.name == "Rock anni 90 (2)"
    assert sorted(p.name for p in (again / "02 - Isola Aux - Secondo").iterdir()) == [
        "Batteria.wav"
    ]


def test_cancel_leaves_nothing(paths, song):
    cancel = threading.Event()
    seen = []

    def on(value, step):
        seen.append(step)
        if value > 0.3:
            cancel.set()

    other = make(paths.data, 3.0, "secondo", "Secondo")
    songs = [ex.SongSpec(s.name, {"bass": HALF}, rate=0.7) for s in (song, other)]
    with pytest.raises(Cancelled):
        run(paths, spec_for(paths, songs, playlist="P"), Progress(on, cancel))
    assert not list(paths.exports.iterdir())
    assert not list(paths.temp.iterdir())
    assert seen[0].startswith("Brano 1 di 2")


def test_invalid_requests(paths, song):
    with pytest.raises(ex.ExportError):
        ex.validate(spec_for(paths, [ex.SongSpec(song.name, {"vocals": HALF})], fmt="aiff"))
    with pytest.raises(ex.ExportError, match="mute"):
        ex.validate(spec_for(paths, [ex.SongSpec(song.name, {})]))
    with pytest.raises(ex.ExportError):
        ex.validate(spec_for(paths, [ex.SongSpec(song.name, {"piano": HALF})]))


# ---------------------------------------------------------------- API
def test_api_export(paths, song):
    with TestClient(create_app(paths)) as c:
        assert c.get("/api/export/defaults").json() == {"folder": str(paths.exports)}
        body = {
            "songs": [{"song_id": song.name, "tracks": {"bass": {"left": 0.5, "right": 0.5}}}],
            "folder": str(paths.exports),
            "format": "mp3",
        }
        job = c.post("/api/export", json=body).json()
        assert job["kind"] == "esporta" and job["song_id"] == song.name
        c.app.state.jobs.wait_idle(60)
        done = c.get(f"/api/jobs/{job['id']}").json()
        assert done["state"] == "completato", done
        assert done["output"] == str(paths.exports / "Isola Aux - Brano di prova.mp3")
        assert c.post("/api/export", json={**body, "format": "aiff"}).status_code == 400
        bad = {**body, "songs": [{"song_id": "nessuno", "tracks": {}}]}
        assert c.post("/api/export", json=bad).status_code == 404
        pl = c.post("/api/export", json={**body, "playlist": "Prova"}).json()
        assert pl["song_id"] is None and "Prova" in pl["source"]
        c.app.state.jobs.wait_idle(60)
