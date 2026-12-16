"""Step 2: stem separation with Demucs htdemucs_6s on CPU.

Output stems: vocals, drums, bass, guitar, other. The model's "piano" stem and the
reconstruction residual (original minus sum of stems) are added to "other", so that
with every fader at 100% the mix is identical to the original.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path

import numpy as np
import soundfile as sf

from .. import models
from ..ffmpeg import SAMPLE_RATE
from ..progress import Progress
from ..slim import install_placeholders
from ..song import STEMS, read_meta, write_meta

log = logging.getLogger(__name__)

MODEL_NAME = "htdemucs_6s"
MODEL_VERSION = "demucs-4.0.1"


class _ProgressPool:
    """Executor-like object for demucs.apply_model: runs chunks lazily on .result()
    and reports progress/cancellation per chunk."""

    def __init__(self, progress: Progress) -> None:
        self.progress = progress
        self.submitted = 0
        self.done = 0

    def submit(self, fn, *args, **kwargs):
        self.submitted += 1
        pool = self

        class _Future:
            def result(self_inner):
                pool.progress.check()
                out = fn(*args, **kwargs)
                pool.done += 1
                pool.progress.update(pool.done / max(pool.submitted, 1))
                return out

        return _Future()

    def shutdown(self, *a, **k) -> None:
        pass


_model_cache: dict[str, object] = {}


def _load_model(progress: Progress | None = None):
    if MODEL_NAME not in _model_cache:
        install_placeholders()
        from demucs.pretrained import get_model

        models.ensure("separazione", progress)  # first use: download with progress

        model = get_model(MODEL_NAME)
        model.eval()
        _model_cache[MODEL_NAME] = model
    return _model_cache[MODEL_NAME]


def separate_array(audio: np.ndarray, progress: Progress | None = None) -> dict[str, np.ndarray]:
    """Separate a (n, 2) float32 array. Returns {stem: (n, 2) float32}."""
    import torch

    install_placeholders()
    from demucs.apply import apply_model

    progress = progress or Progress()
    torch.set_num_threads(os.cpu_count() or 4)
    model = _load_model(progress)

    wav = torch.from_numpy(np.ascontiguousarray(audio.T))
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    x = ((wav - mean) / std)[None]
    with torch.inference_mode():
        out = apply_model(
            model, x, shifts=0, split=True, overlap=0.25, device="cpu", pool=_ProgressPool(progress)
        )[0]
    out = (out * std + mean).numpy()
    raw = {name: out[i].T.astype(np.float32) for i, name in enumerate(model.sources)}

    stems = {name: raw[name] for name in ("vocals", "drums", "bass", "guitar")}
    stems["other"] = raw["other"] + raw["piano"]
    residual = audio - sum(stems.values())
    stems["other"] = stems["other"] + residual
    return stems


def separate_song(folder: Path, progress: Progress | None = None) -> list[str]:
    """Separate ``folder/original.flac`` into ``folder/stems/*.flac``; update meta.json."""
    progress = progress or Progress()
    meta = read_meta(folder)
    audio, sr = sf.read(folder / "original.flac", dtype="float32", always_2d=True)
    if sr != SAMPLE_RATE:
        raise ValueError(f"sample rate inatteso: {sr}")
    if audio.shape[1] == 1:
        audio = np.repeat(audio, 2, axis=1)

    stems = separate_array(audio, progress)

    out_dir = folder / "stems"
    out_dir.mkdir(exist_ok=True)
    for name in STEMS:
        tmp = out_dir / f"{name}.tmp.flac"
        sf.write(tmp, np.clip(stems[name], -1.0, 1.0), SAMPLE_RATE, subtype="PCM_16")
        os.replace(tmp, out_dir / f"{name}.flac")

    meta["stems"] = list(STEMS)
    meta["stem_levels_db"] = {
        name: round(float(10 * np.log10(np.mean(stems[name] ** 2) + 1e-12)), 1) for name in STEMS
    }
    meta["models"]["separation"] = f"{MODEL_NAME}@{MODEL_VERSION}"
    meta["status"] = "separato"
    write_meta(folder, meta)
    log.info("separato %s", folder.name)
    return list(STEMS)
