"""Slow tests: run the real Demucs model on a short synthetic clip."""

import numpy as np
import pytest
import soundfile as sf
from isola_aux.pipeline import importa, separa
from isola_aux.progress import Cancelled, Progress
from isola_aux.song import STEMS, read_meta

pytestmark = pytest.mark.slow


def test_separation_writes_stems_and_reconstructs_original(paths, wav_file):
    folder = paths.song(importa.import_file(wav_file, paths))
    seen = []
    separa.separate_song(folder, Progress(lambda v, s: seen.append(v)))

    meta = read_meta(folder)
    assert meta["stems"] == list(STEMS) and meta["status"] == "separato"
    assert meta["models"]["separation"].startswith("htdemucs_6s")
    original, _ = sf.read(folder / "original.flac", dtype="float32")
    total = sum(sf.read(folder / "stems" / f"{s}.flac", dtype="float32")[0] for s in STEMS)
    null_db = 10 * np.log10(np.mean((original - total) ** 2) / np.mean(original**2))
    assert null_db < -60, f"null test {null_db:.1f} dB"  # residual folded into "other"
    assert seen and seen[-1] == pytest.approx(1.0)


def test_separation_can_be_cancelled(paths, wav_file):
    folder = paths.song(importa.import_file(wav_file, paths))
    progress = Progress()
    progress.cancel_event.set()
    with pytest.raises(Cancelled):
        separa.separate_song(folder, progress)
    assert not (folder / "stems" / "vocals.flac").exists()
