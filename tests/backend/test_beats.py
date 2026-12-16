import json

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient
from isola_aux import analysis
from isola_aux.api import create_app
from isola_aux.paths import get_paths, use_model_cache
from isola_aux.pipeline import beats, importa
from isola_aux.song import read_meta


def grid(bpm: float, n: int, start: float = 0.5, per_bar: int = 4):
    times = [start + i * 60.0 / bpm for i in range(n)]
    return times, times[::per_bar]


def test_summarize_bpm_and_meter():
    times, down = grid(120, 32, per_bar=3)
    s = beats.summarize(times, down)
    assert s["bpm"] == 120.0
    assert s["beats_per_bar"] == 3
    assert s["downbeats"] == pytest.approx(down, abs=1e-3)


def test_summarize_snaps_and_cleans_downbeats():
    times, down = grid(100, 16)
    noisy = [d + 0.03 for d in down] + [99.0]  # off by 30 ms, plus one far from any beat
    s = beats.summarize(times + times[:3], noisy)  # duplicated beats are merged
    assert len(s["times"]) == 16
    assert s["downbeats"] == pytest.approx(down, abs=1e-3)
    assert s["beats_per_bar"] == 4


def test_summarize_without_beats_is_safe():
    s = beats.summarize([], [])
    assert (s["times"], s["downbeats"], s["bpm"], s["beats_per_bar"]) == ([], [], 0.0, 4)


def intervals(s):
    return np.diff(np.asarray(s["times"]))


def bar_lengths(s):
    t = np.asarray(s["times"])
    return set(np.diff(np.searchsorted(t, s["downbeats"])).tolist())


def test_double_speed_stretch_is_folded():
    # 81 BPM with 5 s tracked at double speed (as in a real song's intro)
    times = [i * 0.74 for i in range(10)]
    times += [times[-1] + 0.37 * k for k in range(1, 15)]  # keeps the phase, like the model
    times += [times[-1] + 0.74 * k for k in range(1, 30)]
    s = beats.summarize(times, times[::4])
    assert intervals(s).min() > 0.7 and intervals(s).max() < 0.78
    assert s["bpm"] == pytest.approx(81.1, abs=0.2)


def test_half_speed_stretch_is_filled():
    times = [i * 0.4 for i in range(40)]
    times += [times[-1] + 0.8 * k for k in range(1, 10)]  # every other beat missed
    times += [times[-1] + 0.4 * k for k in range(1, 30)]
    s = beats.summarize(times, times[::4])
    assert intervals(s).max() < 0.45 and len(s["times"]) == len(times) + 9


def test_real_tempo_changes_are_followed():
    # 120 -> 100 BPM, and a final part 1.5x slower (a change of feel, not an error)
    times = [i * 0.5 for i in range(40)]
    times += [times[-1] + 0.6 * k for k in range(1, 40)]
    times += [times[-1] + 0.9 * k for k in range(1, 20)]
    s = beats.summarize(times, times[::4])
    assert len(s["times"]) == len(times)


def test_downbeats_also_found_mid_bar_do_not_split_bars():
    times = [0.5 + i * 0.5 for i in range(96)]
    down = times[::4]
    # in two stretches the model also marks beat 3 as a bar start
    extra = [times[i] for i in range(10, 40, 4)] + [times[i] for i in range(60, 80, 4)]
    extra = [t + 1.0 for t in extra]
    s = beats.summarize(times, sorted(down + extra))
    assert s["beats_per_bar"] == 4
    assert bar_lengths(s) == {4}
    assert s["downbeats"][0] == pytest.approx(0.5)


def test_three_four_is_recognised():
    times = [i * 0.5 for i in range(60)]
    s = beats.summarize(times, times[::3])
    assert s["beats_per_bar"] == 3 and bar_lengths(s) == {3}


def test_old_analysis_is_recleaned_when_read(song):
    # an analysis written before the cleanup: double-speed stretch, no "cleanup" key
    times = [i * 0.74 for i in range(24)] + [17.02 + 0.37 * k for k in range(1, 9)]
    analysis.write_section(
        song, "beats", {"times": times, "downbeats": times[::4], "bpm": 99, "beats_per_bar": 4},
        beats.MODEL_ID,
    )  # fmt: skip
    data = beats.current_analysis(song)
    assert data["beats"]["cleanup"] == beats.CLEANUP_VERSION
    assert data["beats"]["raw"]["times"] == pytest.approx(times)
    assert np.diff(data["beats"]["times"]).min() > 0.7
    assert read_meta(song)["bpm"] == data["beats"]["bpm"]
    assert analysis.read_analysis(song)["beats"]["cleanup"] == beats.CLEANUP_VERSION


def fake_detector(_signal, sr):
    assert sr == 44100
    return grid(120, 12)


@pytest.fixture
def song(paths, wav_file):
    return paths.song(importa.import_file(wav_file, paths))


def test_analyze_writes_versioned_analysis(song):
    beats.analyze_beats(song, detector=fake_detector)
    data = json.loads((song / "analysis.json").read_text(encoding="utf-8"))
    assert data["schema_version"] == analysis.SCHEMA_VERSION
    assert data["models"]["beats"] == beats.MODEL_ID
    assert data["beats"]["bpm"] == 120.0 and len(data["beats"]["times"]) == 12
    meta = read_meta(song)
    assert meta["models"]["beats"] == beats.MODEL_ID and meta["bpm"] == 120.0


def test_analysis_sections_are_kept_and_future_versions_refused(song):
    analysis.write_section(song, "chords", {"x": 1}, "test@1")
    beats.analyze_beats(song, detector=fake_detector)
    data = analysis.read_analysis(song)
    assert data["chords"] == {"x": 1} and set(data["models"]) == {"chords", "beats"}

    old = {"beats": {"times": []}}  # a file without version is migrated to v1
    (song / "analysis.json").write_text(json.dumps(old), encoding="utf-8")
    assert analysis.read_analysis(song)["schema_version"] == analysis.SCHEMA_VERSION

    (song / "analysis.json").write_text(json.dumps({"schema_version": 99}), encoding="utf-8")
    with pytest.raises(ValueError):
        analysis.read_analysis(song)


def test_api_analyze_and_read(paths, song):
    def runner_for(song_id, *_args):
        def run(_source, p, progress, _on_song):
            beats.analyze_beats(p.song(song_id), progress, detector=fake_detector)
            return song_id

        return run

    with TestClient(create_app(paths, analysis_runner=runner_for)) as client:
        sid = song.name
        assert client.get(f"/api/songs/{sid}/analysis").status_code == 204
        job = client.post(f"/api/songs/{sid}/analyze").json()
        assert job["kind"] == "analisi" and job["song_id"] == sid
        client.app.state.jobs.wait_idle(30)
        assert client.get(f"/api/jobs/{job['id']}").json()["state"] == "completato"
        data = client.get(f"/api/songs/{sid}/analysis").json()
        assert data["beats"]["bpm"] == 120.0
        assert client.post("/api/songs/nope/analyze").status_code == 404


@pytest.mark.slow
def test_beat_this_on_click_track(paths, tmp_path, synth):
    """Real model (downloaded once into the project cache) on the 120 BPM fixture."""
    use_model_cache(get_paths())
    audio, truth = synth
    long_audio = np.concatenate([audio] * 3)  # 18 s, still exactly 120 BPM
    src = tmp_path / "click.wav"
    sf.write(src, long_audio, 44100)
    folder = paths.song(importa.import_file(src, paths))
    s = beats.analyze_beats(folder)
    assert abs(s["bpm"] - truth["bpm"]) <= 1.0
    assert s["beats_per_bar"] == 4
    expected = np.arange(0, 18, 0.5)
    hits = sum(np.min(np.abs(np.asarray(s["times"]) - t)) < 0.07 for t in expected[1:-1])
    assert hits >= 0.9 * (len(expected) - 2)
