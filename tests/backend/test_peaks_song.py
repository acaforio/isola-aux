import json

import numpy as np
import pytest
import soundfile as sf
from isola_aux.pipeline import importa, peaks
from isola_aux.song import STEMS, migrate, new_song_id, read_meta, write_meta


def test_peaks_of_bins_and_max():
    sr = 1000
    audio = np.zeros((2500, 2), dtype=np.float32)
    audio[5, 1] = -0.5
    audio[2400, 0] = 0.25
    p = peaks.peaks_of(audio, sr, rate=100)  # hop 10
    assert p.shape == (250,)
    assert p[0] == pytest.approx(0.5) and p[240] == pytest.approx(0.25)


def test_build_peaks_with_stems(paths, wav_file):
    folder = paths.song(importa.import_file(wav_file, paths))
    audio, sr = sf.read(folder / "original.flac", dtype="float32")
    (folder / "stems").mkdir()
    for s in STEMS:
        sf.write(folder / "stems" / f"{s}.flac", audio * 0.2, sr)
    meta = read_meta(folder)
    meta["stems"] = list(STEMS)
    write_meta(folder, meta)

    out = peaks.build_peaks(folder)
    data = json.loads(out.read_text())
    assert data["rate"] == 100
    assert set(data["tracks"]) == {"original", *STEMS}
    n = len(data["tracks"]["original"])
    assert abs(n - 600) <= 1
    assert max(data["tracks"]["original"]) == 255
    assert all(0 <= v <= 255 for v in data["tracks"]["vocals"])
    assert read_meta(folder)["status"] == "pronto"


def test_song_id_is_safe_slug():
    sid = new_song_id("Marea Di Prova Onda Lunga (live)!")
    assert sid.startswith("marea-di-prova-onda-lunga-live-")
    assert all(c.isalnum() or c == "-" for c in sid)


def test_meta_from_future_version_is_refused():
    with pytest.raises(ValueError):
        migrate({"schema_version": 999})
