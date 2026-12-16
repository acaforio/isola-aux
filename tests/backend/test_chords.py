import json

import librosa
import numpy as np
import pytest
from fastapi.testclient import TestClient
from genera import render
from isola_aux import analysis, processing
from isola_aux.api import create_app
from isola_aux.pipeline import beats, chords, importa
from isola_aux.song import read_meta


def mono(audio: np.ndarray) -> np.ndarray:
    return librosa.resample(audio.mean(axis=1), orig_sr=44100, target_sr=chords.SR)


def label_at(segments, t: float) -> str:
    return next(s["label"] for s in segments if s["start"] <= t < s["end"])


def accuracy(segments, truth) -> float:
    """Share of the beats whose chord is right (checked in the middle of each beat)."""
    ok = total = 0
    for c in truth["chords"]:
        for t in np.arange(c["start"] + 0.25, c["end"], 0.5):
            total += 1
            ok += label_at(segments, t) == c["chord"]
    return ok / total


@pytest.fixture(scope="module")
def song20():
    return render(20.0)


def test_known_chords_and_key(song20):
    audio, truth = song20
    section, key = chords.detect(mono(audio), truth["beats"], truth["downbeats"], 4)
    assert accuracy(section["segments"], truth) >= 0.9
    assert key["label"] == "C" and key["mode"] == "major"
    assert key["a4_hz"] == pytest.approx(440, abs=1.5)
    # segments cover the whole song, without gaps, and merge repeated chords
    segs = section["segments"]
    assert segs[0]["start"] == 0 and segs[-1]["end"] == pytest.approx(20, abs=0.01)
    assert all(a["end"] == b["start"] for a, b in zip(segs, segs[1:], strict=False))
    assert all(a["label"] != b["label"] for a, b in zip(segs, segs[1:], strict=False))


def test_detuned_song_measures_its_a4(song20):
    # played 30 cents flat (A4 = 432.5 Hz): same chords, beats a bit later
    audio, truth = song20
    factor = 2 ** (-0.3 / 12)
    y = librosa.resample(mono(audio), orig_sr=chords.SR * factor, target_sr=chords.SR)
    scale = 1 / factor
    beats_t = [t * scale for t in truth["beats"]]
    section, key = chords.detect(y, beats_t, beats_t[::4], 4)
    assert key["a4_hz"] == pytest.approx(432.5, abs=2)
    stretched = {
        "chords": [
            {**c, "start": c["start"] * scale, "end": c["end"] * scale} for c in truth["chords"]
        ]
    }
    assert accuracy(section["segments"], stretched) >= 0.9


def test_transposed_song_in_a_flat_key(song20):
    # +3 semitones: Eb Bb Cm Ab, key Eb (written with flats)
    audio, truth = song20
    factor = 2 ** (3 / 12)
    y = librosa.resample(mono(audio), orig_sr=chords.SR * factor, target_sr=chords.SR)
    scale = 1 / factor
    beats_t = [t * scale for t in truth["beats"]]
    section, key = chords.detect(y, beats_t, beats_t[::4], 4)
    assert key["label"] == "Eb"
    names = {"C": "Eb", "G": "Bb", "Am": "Cm", "F": "Ab"}
    moved = {
        "chords": [
            {"start": c["start"] * scale, "end": c["end"] * scale, "chord": names[c["chord"]]}
            for c in truth["chords"]
        ]
    }
    assert accuracy(section["segments"], moved) >= 0.9


def test_silence_has_no_chords():
    y = np.zeros(chords.SR * 6, dtype=np.float32)
    section, key = chords.detect(y, [0.5 * i for i in range(1, 12)], [], 4)
    assert [s["label"] for s in section["segments"]] == ["N"]
    assert key["a4_hz"] == 440.0


def test_names_and_spelling():
    assert chords.key_label(3, "minor") == "Ebm"
    assert chords.key_label(6, "major") == "F#"
    assert chords.key_label(8, "minor") == "G#m"
    assert chords.chord_label(10, "maj", chords.uses_flats(3, "minor")) == "Bb"
    assert chords.chord_label(1, "min", chords.uses_flats(4, "major")) == "C#m"
    assert chords.chord_label(None, None, True) == "N"


def test_changes_are_easier_on_the_downbeat():
    bounds = np.arange(0, 8.5, 0.5)
    p = chords.change_probs(bounds, [0.0, 2.0, 4.0, 6.0], 4)
    assert p[0] == p[4] == chords.P_CHANGE_DOWNBEAT
    assert p[2] == chords.P_CHANGE_MIDBAR and p[1] == chords.P_CHANGE_OTHER


def test_lv_chordia_on_known_chords(song20):
    audio, truth = song20
    y = mono(audio)
    section, key = chords.detect_lv(y, y, truth["beats"], truth["downbeats"], 4)
    assert section["method"] == "lv-chordia"
    assert accuracy(section["segments"], truth) >= 0.9
    assert key["label"] == "C"
    # changes sit on the beats (the model's own grid is ~23 ms)
    beat_set = {round(t, 3) for t in truth["beats"]}
    assert all(s["start"] in beat_set for s in section["segments"][1:])


def test_sheet_chords_are_aligned_with_their_names(song20):
    # the sheet says sevenths: the audio has triads, but only the sheet's chords exist,
    # so each bar gets the sheet chord with the same root
    audio, truth = song20
    sheet = [(0, "maj7", None), (7, "7", None), (9, "min7", None), (5, "maj7", None)]
    section, key = chords.align_sheet(mono(audio), sheet * 2, truth["beats"], truth["downbeats"])
    names = {"C": "Cmaj7", "G": "G7", "Am": "Am7", "F": "Fmaj7"}
    renamed = {"chords": [{**c, "chord": names[c["chord"]]} for c in truth["chords"]]}
    assert accuracy(section["segments"], renamed) >= 0.9
    assert section["method"] == "testo" and key["label"] == "C"


def test_sheet_for_a_detuned_guitar_is_transposed_to_the_audio(song20):
    # chord sites write guitar shapes: a band tuned down half a step plays "E" shapes
    # that sound as Eb. Here the sheet is half a step above the audio (C# for C, ...).
    audio, truth = song20
    sheet = [(1, "maj", None), (8, "maj", None), (10, "min", None), (6, "maj", None)]
    section, key = chords.align_sheet(mono(audio), sheet * 2, truth["beats"], truth["downbeats"])
    assert section["sheet_shift"] == -1
    assert accuracy(section["segments"], truth) >= 0.9
    assert key["label"] == "C"
    # a sheet in the right key is not moved
    right = [(0, "maj", None), (7, "maj", None), (9, "min", None), (5, "maj", None)]
    section, _ = chords.align_sheet(mono(audio), right, truth["beats"], truth["downbeats"])
    assert section["sheet_shift"] == 0


def test_sheet_that_does_not_fit_the_audio_is_refused(song20):
    _audio, truth = song20
    noise = np.random.default_rng(1).normal(0, 0.1, int(20 * chords.SR)).astype(np.float32)
    with pytest.raises(ValueError, match="non corrispondono"):
        chords.align_sheet(noise, [(0, "maj", None), (7, "maj", None)], truth["beats"], [])


def test_snap_to_beats_moves_changes_and_drops_slivers():
    beats_t = [0.5 * i for i in range(1, 16)]
    segs = [
        chords.chord_dict(0, 1.93, 0, "maj", None, True),
        chords.chord_dict(1.93, 2.04, 2, "min", None, True),  # sliver after snapping
        chords.chord_dict(2.04, 4.08, 7, "maj", None, True),
        chords.chord_dict(4.08, 8.0, 5, "maj", None, True),
    ]
    out = chords.snap_to_beats(segs, beats_t)
    assert [(s["start"], s["label"]) for s in out] == [(0.0, "C"), (2.0, "G"), (4.0, "F")]
    assert out[-1]["end"] == 8.0


@pytest.fixture
def song(paths, wav_file):
    return paths.song(importa.import_file(wav_file, paths))


def fake_detector(_signal, _sr):
    times = [0.5 * i for i in range(12)]
    return times, times[::4]


def test_analyze_chords_writes_sections_and_meta(song):
    beats.analyze_beats(song, detector=fake_detector)
    assert chords.needs_chords(song)
    chords.analyze_chords(song, method="librosa")
    data = json.loads((song / "analysis.json").read_text(encoding="utf-8"))
    assert data["schema_version"] == analysis.SCHEMA_VERSION
    assert data["models"]["chords"].startswith(chords.MODEL_ID + "+librosa-")
    assert data["models"]["key"] == data["models"]["chords"]
    assert data["chords"]["source"] == "original"  # not separated: the mix is used
    assert data["chords"]["method"] == "librosa" and data["chords"]["edited"] is False
    assert label_at(data["chords"]["segments"], 0.5) == "C"
    assert data["key"]["label"] == "C" and "beats" in data
    meta = read_meta(song)
    assert meta["key"] == "C" and meta["a4_hz"] == data["key"]["a4_hz"]
    assert not chords.needs_chords(song)

    # an analysis made by an older "Rapida" algorithm is outdated
    analysis.write_section(song, "chords", data["chords"], "isola-chords@0+librosa-0.1")
    assert chords.needs_chords(song)

    chords.analyze_chords(song)  # default: lv-chordia
    data = analysis.read_analysis(song)
    assert data["chords"]["method"] == "lv-chordia"
    assert data["models"]["chords"].startswith("lv-chordia-")
    assert label_at(data["chords"]["segments"], 0.5) == "C"
    assert not chords.needs_chords(song)


def test_manual_edits_and_restore(song):
    beats.analyze_beats(song, detector=fake_detector)
    chords.analyze_chords(song, method="librosa")
    auto = analysis.read_analysis(song)["chords"]["segments"]
    edited = [
        {"start": 0.0, "end": 2.0, "root": 9, "quality": "min7", "bass": None},
        {"start": 2.0, "end": 4.0, "root": 2, "quality": "maj", "bass": 6},
        {"start": 4.0, "end": 6.0, "root": None, "quality": None, "bass": None},
    ]
    section = chords.save_edits(song, edited)
    assert [s["label"] for s in section["segments"]] == ["Am7", "D/F#", "N"]
    assert section["edited"] and section["auto"]["segments"] == auto
    # a second correction keeps the first automatic version
    chords.save_edits(song, edited[:1] + [{**edited[1], "end": 6.0, "bass": None}])
    data = analysis.read_analysis(song)["chords"]
    assert [s["label"] for s in data["segments"]] == ["Am7", "D"]
    assert data["auto"]["segments"] == auto
    restored = chords.restore_auto(song)
    assert restored["segments"] == auto and not restored["edited"] and "auto" not in restored
    with pytest.raises(ValueError):
        chords.restore_auto(song)
    with pytest.raises(ValueError):
        chords.save_edits(song, [{**edited[0], "end": 3.0}, edited[1]])  # overlapping
    with pytest.raises(ValueError):
        chords.save_edits(song, [{**edited[0], "quality": "jazz"}])


def test_import_lab_and_sheet(song):
    beats.analyze_beats(song, detector=fake_detector)
    lab = "0.0 2.0 C:maj7\n2.0 4.0 G:7/3\n4.0 6.0 A:min\nnot a line\n"
    out = chords.import_lab(song, lab)
    assert [s["label"] for s in out["chords"]["segments"]] == ["Cmaj7", "G7/B", "Am"]
    assert out["chords"]["method"] == "lab"
    with pytest.raises(ValueError):
        chords.import_lab(song, "nothing here")

    # the recognised chords are kept: an import can be undone
    chords.analyze_chords(song, method="librosa")
    recognised = analysis.read_analysis(song)["chords"]["segments"]
    sheet = "Intro: C G\nC          G           Am\nLa mia canzone qui\n[Am]la [F]la"
    out = chords.import_sheet(song, sheet)
    assert out["chords"]["method"] == "testo" and out["chords"]["sheet_chords"] == 7
    assert out["chords"]["auto"] == {"segments": recognised, "method": "librosa"}
    labels = {s["label"] for s in out["chords"]["segments"]}
    assert labels <= {"C", "G", "Am", "F", "N"} and "C" in labels
    with pytest.raises(ValueError):
        chords.import_sheet(song, "solo parole, nessun accordo qui")
    restored = chords.restore_auto(song)
    assert restored["method"] == "librosa" and restored["segments"] == recognised
    assert "sheet_chords" not in restored


def test_only_missing_steps_are_run(song, paths, monkeypatch):
    beats.analyze_beats(song, detector=fake_detector)
    called = []
    monkeypatch.setattr(beats, "analyze_beats", lambda *_a, **_k: called.append("beats"))
    progress = processing.Progress()
    done = processing.analyze(song, paths, progress, only_missing=True, method="librosa")
    assert done == {"beats": True, "chords": True} and called == []
    assert analysis.read_analysis(song)["key"]["label"] == "C"
    # second time nothing is missing: chords are not recomputed either
    monkeypatch.setattr(
        chords, "analyze_chords", lambda *_a, **_k: called.append(("chords", _a[2]))
    )
    processing.analyze(song, paths, progress, only_missing=True)
    assert called == []
    # a full analysis redoes both; chords alone with the chosen method
    processing.analyze(song, paths, progress)
    assert called == ["beats", ("chords", "lv-chordia")]
    called.clear()
    done = processing.analyze(song, paths, progress, do_beats=False, method="librosa")
    assert called == [("chords", "librosa")] and done == {"beats": True, "chords": True}


def test_import_does_not_analyse(paths, wav_file, monkeypatch):
    monkeypatch.setattr(beats, "analyze_beats", lambda *_a, **_k: pytest.fail("beats"))
    monkeypatch.setattr(chords, "analyze_chords", lambda *_a, **_k: pytest.fail("chords"))
    sid = processing.process_source(str(wav_file), paths, processing.Progress(), separate=False)
    assert analysis.read_analysis(paths.song(sid)) is None


def test_api_analysis_and_chords(paths, song):
    seen = []

    def runner_for(song_id, missing_only=False, do_beats=True, do_chords=True, method=""):
        def run(_source, p, progress, _on_song):
            seen.append((missing_only, do_beats, do_chords, method))
            return song_id

        return run

    with TestClient(create_app(paths, analysis_runner=runner_for)) as client:
        beats.analyze_beats(song, detector=fake_detector)
        sid = song.name
        assert client.get(f"/api/songs/{sid}/analysis").json()["missing"] == ["chords", "key"]
        chords.analyze_chords(song, method="librosa")
        assert client.get(f"/api/songs/{sid}/analysis").json()["missing"] == []
        client.post(f"/api/songs/{sid}/analyze?missing_only=true")
        client.app.state.jobs.wait_idle(30)
        client.post(f"/api/songs/{sid}/analyze?beats=false&method=librosa")
        client.app.state.jobs.wait_idle(30)
        assert client.post(f"/api/songs/{sid}/analyze?method=magia").status_code == 400

        found = client.post("/api/chords/parse", json={"text": "Am  G  C\nparole"}).json()
        assert found == {"chords": ["Am", "G", "C"]}

        seg = {"start": 0, "end": 6, "root": 2, "quality": "min7"}
        r = client.put(f"/api/songs/{sid}/chords", json={"segments": [seg]})
        assert r.status_code == 200 and r.json()["segments"][0]["label"] == "Dm7"
        bad = client.put(f"/api/songs/{sid}/chords", json={"segments": [{**seg, "end": -1}]})
        assert bad.status_code == 400
        assert client.delete(f"/api/songs/{sid}/chords/edits").json()["edited"] is False
        assert client.delete(f"/api/songs/{sid}/chords/edits").status_code == 400

        job = client.post(f"/api/songs/{sid}/chords/text", json={"text": "C G Am F"}).json()
        client.app.state.jobs.wait_idle(60)
        assert client.get(f"/api/jobs/{job['id']}").json()["state"] == "completato"
        data = client.get(f"/api/songs/{sid}/analysis").json()
        assert data["chords"]["method"] == "testo"
        no_chords = client.post(f"/api/songs/{sid}/chords/text", json={"text": "ciao a tutti"})
        assert no_chords.status_code == 400
    assert seen == [(True, True, True, "lv-chordia"), (False, False, True, "librosa")]
