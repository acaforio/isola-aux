import numpy as np
import pytest
from fastapi.testclient import TestClient
from isola_aux import analysis
from isola_aux.api import LyricsRequest, create_app
from isola_aux.paths import get_paths, use_model_cache
from isola_aux.pipeline import importa, lyrics
from isola_aux.progress import Progress
from isola_aux.song import read_meta

LRC = """[ar:Artista Prova]
[ti:Brano Prova]
[00:01.00]Prima riga del testo
[00:02.50] Seconda <00:02.80>riga
[00:04.00][00:05.20]Ritornello
[00:05.80]
"""


def test_parse_lrc_and_lines():
    entries = lyrics.parse_lrc(LRC)
    assert entries == [
        (1.0, "Prima riga del testo"),
        (2.5, "Seconda riga"),
        (4.0, "Ritornello"),
        (5.2, "Ritornello"),
        (5.8, ""),
    ]
    lines = lyrics.lrc_lines(entries, duration=6.0)
    assert [(x["start"], x["end"], x["text"]) for x in lines] == [
        (1.0, 2.5, "Prima riga del testo"),
        (2.5, 4.0, "Seconda riga"),
        (4.0, 5.2, "Ritornello"),
        (5.2, 5.8, "Ritornello"),  # the empty line ends it
    ]
    # [offset:+500] means half a second earlier
    assert lyrics.parse_lrc("[offset:+500]\n[00:01.00]a\n")[0][0] == 0.5
    assert lyrics.is_lrc(LRC) and not lyrics.is_lrc("solo testo\nsenza tempi")


def test_plain_text_and_search_query():
    text = "[Chorus]\nPrima riga\n\n(Ritornello)\nSeconda riga (oh oh)\n"
    assert lyrics.text_lines(text) == ["Prima riga", "Seconda riga (oh oh)"]
    assert lyrics.norm("Perché,") == "perche"
    assert lyrics.clean_query("", "Ligabue - Balliamo sul mondo (Official Video) [HD]") == (
        "Ligabue",
        "Balliamo sul mondo",
    )
    assert lyrics.clean_query("Queen", "Under Pressure feat. David Bowie") == (
        "Queen",
        "Under Pressure",
    )


def record(rid, duration, synced=None, plain=None, title="Onda Lunga", artist="Marea di Prova"):
    return {
        "id": rid,
        "trackName": title,
        "artistName": artist,
        "duration": duration,
        "syncedLyrics": synced,
        "plainLyrics": plain,
        "instrumental": False,
    }


def test_pick_the_version_of_the_song():
    studio = record(1, 259.0, synced="[01:00.00]x", plain="x")
    live = record(2, 297.0, synced="[01:05.00]x", plain="x")
    other = record(3, 297.0, synced="[00:01.00]y", title="Rooster")
    synced, text = lyrics.pick([studio, live, other], "Marea Di Prova", "Onda Lunga", 297.6)
    assert synced["id"] == 2 and text["id"] == 2
    # only the studio version: its text is used, but not its times
    synced, text = lyrics.pick([studio, other], "Marea Di Prova", "Onda Lunga", 297.6)
    assert synced is None and text["id"] == 1
    assert lyrics.record_text(record(4, 1, synced="[00:01.00]a\n[00:02.00]b")) == "a\nb"
    # several synced versions: the one the others agree with, not the closest length
    shifted = record(5, 297.6, synced="[00:59.20]We chase\n[01:10.00]We face")
    agreed = [
        record(10 + k, 297.0, synced="[01:30.10]We chase\n[01:41.80]We face") for k in range(3)
    ]
    synced, _ = lyrics.pick([shifted, *agreed], "Marea Di Prova", "Onda Lunga", 297.6)
    assert synced["id"] == 10


def test_line_starts_snap_to_where_the_voice_starts():
    sr = lyrics.WHISPER_SR
    y = np.zeros(10 * sr, dtype=np.float32)
    for a, b in ((1.0, 3.0), (5.0, 8.0)):  # two sung phrases
        t = np.arange(int((b - a) * sr)) / sr
        y[int(a * sr) : int(b * sr)] = 0.3 * np.sin(2 * np.pi * 220 * t)
    onsets = lyrics.vocal_onsets(y)
    assert np.allclose(onsets, [1.0, 5.0], atol=0.06)
    lines = [
        {"start": 2.2, "end": 3.0, "text": "a", "words": words((2.2, 3.0, "a"))},
        {"start": 6.5, "end": 8.0, "text": "b"},
        {"start": 9.9, "end": 10.0, "text": "c"},  # no voice starts near it: unchanged
    ]
    out = lyrics.snap_lines(lines, onsets)
    assert [x["start"] for x in out] == pytest.approx([1.0, 5.0, 9.9], abs=0.06)
    assert out[0]["words"][0]["start"] == pytest.approx(1.0, abs=0.06)


def words(*items):
    return [{"start": s, "end": e, "text": t} for s, e, t in items]


def test_text_is_placed_on_the_heard_words():
    lines = ["We chase misprinted lies", "Nessuna parola sentita", "And yet I fight"]
    heard = words(
        (10.0, 10.3, "we"),
        (10.3, 10.7, "chase"),
        (10.7, 11.5, "misprinted"),  # "lies" not heard
        (15.0, 15.2, "and"),
        (15.2, 15.4, "yet"),
        (15.4, 15.6, "i"),
        (15.6, 16.0, "fight"),
    )
    out, match = lyrics.align_text(lines, heard)
    assert out[0]["start"] == 10.0 and out[0]["end"] == 11.5
    assert [w["text"] for w in out[0]["words"]] == ["We", "chase", "misprinted", "lies"]
    assert out[0]["words"][3]["start"] >= 11.5  # the missed word after the heard ones
    assert out[2]["start"] == 15.0 and out[2]["end"] == 16.0
    # the line with no heard word sits between its neighbours
    assert out[1]["guess"] and 11.5 <= out[1]["start"] < out[1]["end"] <= 15.0
    assert match == pytest.approx(7 / 11, abs=1e-3)


def test_transcription_lines_split_at_pauses():
    seg = {
        "start": 0,
        "end": 5,
        "words": words((0.0, 0.4, "uno"), (0.4, 0.8, "due"), (2.0, 2.4, "tre")),
    }
    out = lyrics.words_to_lines([seg])
    assert [x["text"] for x in out] == ["uno due", "tre"]
    # a word split by the model stays one word; a full stop ends a line of 4+ words
    glued = words((0.0, 0.2, "l"), (0.2, 0.6, "'avevo"), (0.6, 0.9, "detto"), (0.9, 1.2, "io."))
    glued[1]["glue"] = True
    seg = {"start": 0, "end": 2, "words": [*glued, *words((1.3, 1.6, "poi"))]}
    out = lyrics.words_to_lines([seg])
    assert [x["text"] for x in out] == ["l'avevo detto io.", "poi"]


@pytest.fixture
def song(paths, wav_file):
    return paths.song(importa.import_file(wav_file, paths))


def fake_fetch(records, calls=None):
    def fetch(path, params):
        if calls is not None:
            calls.append((path, params))
        if path == "get":
            return next((r for r in records if abs(r["duration"] - params["duration"]) < 1), None)
        return records

    return fetch


def fake_transcriber(calls):
    heard = words((1.0, 1.4, "prima"), (1.4, 1.8, "riga"), (3.0, 3.5, "seconda"))

    def run(y, language, progress):
        calls.append(y.size)
        progress.update(1.0)
        return [{"start": 1.0, "end": 3.5, "words": heard}], "it"

    return run


def test_find_lyrics_synced_from_lrclib(song, paths):
    calls, heard = [], []
    rec = record(7, 6.0, synced=LRC, title="Brano Prova", artist="Artista Prova")
    section = lyrics.find_lyrics(
        song, paths.whisper, fetch=fake_fetch([rec], calls), transcriber=fake_transcriber(heard)
    )
    assert section["source"] == "lrclib" and section["lrclib_id"] == 7
    assert section["lines"][0] == {"start": 1.0, "end": 2.5, "text": "Prima riga del testo"}
    assert not heard  # no transcription needed
    assert calls[0] == (
        "get",
        {"artist_name": "Artista Prova", "track_name": "Brano Prova", "duration": 6},
    )
    data = analysis.read_analysis(song)
    assert data["lyrics"]["offset"] == 0.0 and data["models"]["lyrics"] == "lrclib"


def test_find_lyrics_text_with_times_from_the_voice(song, paths):
    heard = []
    rec = record(8, 200.0, plain="Prima riga\nSeconda volta", title="Brano Prova")
    section = lyrics.find_lyrics(
        song,
        paths.whisper,
        artist="",
        fetch=fake_fetch([rec]),
        transcriber=fake_transcriber(heard),
    )
    assert heard == [6 * lyrics.WHISPER_SR]  # the voice was transcribed (16 kHz)
    assert section["source"] == "lrclib+voce" and section["language"] == "it"
    assert section["lines"][0]["start"] == 1.0 and section["lines"][1]["start"] == 3.0
    assert analysis.read_analysis(song)["models"]["lyrics"].startswith("lrclib+faster-whisper")


def test_find_lyrics_offline_transcribes_the_voice(song, paths):
    def offline(_path, _params):
        raise OSError("rete non disponibile")

    section = lyrics.find_lyrics(
        song, paths.whisper, fetch=offline, transcriber=fake_transcriber([])
    )
    assert section["source"] == "voce"
    assert [x["text"] for x in section["lines"]] == ["prima riga", "seconda"]


def test_pasted_lyrics_lrc_or_plain_and_offset(song, paths):
    with pytest.raises(ValueError):
        lyrics.set_offset(song, 1.0)
    section = lyrics.import_lyrics(song, paths.whisper, LRC)
    assert section["source"] == "lrc" and len(section["lines"]) == 4
    section = lyrics.import_lyrics(
        song, paths.whisper, "Prima riga\nSeconda", transcriber=fake_transcriber([])
    )
    assert section["source"] == "testo" and section["match"] == 1.0
    assert lyrics.set_offset(song, -1.25)["offset"] == -1.25
    assert lyrics.set_offset(song, 99)["offset"] == lyrics.MAX_OFFSET
    assert analysis.read_analysis(song)["lyrics"]["source"] == "testo"


def test_api_lyrics_and_song_meta(paths, song):
    def runner(song_id, req, text):
        def run(_source, p, progress, _on_song):
            folder = p.song(song_id)
            if text is not None:
                lyrics.import_lyrics(folder, p.whisper, text, progress)
            else:
                r = req or LyricsRequest()
                rec = record(9, 6.0, synced=LRC, title="Nuovo titolo", artist="Nuovo artista")
                lyrics.find_lyrics(
                    folder, p.whisper, progress, r.artist, r.title, fetch=fake_fetch([rec])
                )
            return song_id

        return run

    app = create_app(paths, runner=lambda *_a: "", lyrics_runner=runner)
    with TestClient(app) as client:
        sid = song.name
        r = client.patch(
            f"/api/songs/{sid}", json={"title": "Nuovo titolo", "artist": "Nuovo artista"}
        )
        assert r.status_code == 200 and r.json()["title"] == "Nuovo titolo"
        assert read_meta(song)["artist"] == "Nuovo artista"

        assert client.put(f"/api/songs/{sid}/lyrics/offset", json={"offset": 1}).status_code == 400
        job = client.post(f"/api/songs/{sid}/lyrics/find", json={}).json()
        assert job["kind"] == "analisi" and job["song_id"] == sid
        app.state.jobs.wait_idle(30)
        assert client.get(f"/api/jobs/{job['id']}").json()["state"] == "completato"
        data = client.get(f"/api/songs/{sid}/analysis").json()
        assert data["lyrics"]["source"] == "lrclib" and data["lyrics"]["lrclib_id"] == 9

        assert (
            client.post(f"/api/songs/{sid}/lyrics/text", json={"text": " \n "}).status_code == 400
        )
        job = client.post(f"/api/songs/{sid}/lyrics/text", json={"text": LRC}).json()
        app.state.jobs.wait_idle(30)
        assert client.get(f"/api/songs/{sid}/analysis").json()["lyrics"]["source"] == "lrc"
        r = client.put(f"/api/songs/{sid}/lyrics/offset", json={"offset": 0.5})
        assert r.status_code == 200 and r.json()["offset"] == 0.5


@pytest.mark.slow
def test_real_whisper_runs_on_the_voice_stem(synth):
    """Loads the real model (downloaded once into the project cache) and transcribes 6 s
    of the synthetic song: tones, no words, so no lines, but no error either."""
    audio, _ = synth
    import librosa

    paths = get_paths()
    use_model_cache(paths)

    y = librosa.resample(audio.mean(axis=1), orig_sr=44100, target_sr=lyrics.WHISPER_SR)
    segments, language = lyrics.make_transcriber(paths.whisper)(y, None, Progress())
    assert isinstance(segments, list) and isinstance(language, str)
