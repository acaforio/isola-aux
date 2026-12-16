"""AI model files: which ones exist, and their download with progress.

The packaged app ships without models (user choice, Phase 10). At the first start the app
downloads them all in one job (``ensure_all``, job kind "modelli"); a model still missing
when a job needs it (download skipped or cancelled) is downloaded then (``ensure``).
Afterwards everything works offline.
Files land exactly where the libraries look for them (torch hub layout for Demucs and
beat_this, a plain folder for faster-whisper), so the libraries never download by
themselves. A download goes to ``<file>.part`` and is renamed only when complete.
"""

from __future__ import annotations

import logging
import os
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from .disk import SPACE_MARGIN, free_bytes
from .disk import mb as _mb
from .paths import Paths, get_paths
from .progress import Progress

log = logging.getLogger(__name__)

CHUNK = 1 << 20
TIMEOUT_S = 30
# base URL used instead of the original addresses (tests, or a local copy of the files)
MIRROR_ENV = "ISOLA_MODELS_MIRROR"


class ModelDownloadError(Exception):
    """A model could not be downloaded (message in Italian, for the user)."""


@dataclass(frozen=True)
class ModelFile:
    url: str
    name: str
    size: int


@dataclass(frozen=True)
class Model:
    key: str
    label: str  # Italian, "il modello <label>"
    files: tuple[ModelFile, ...]
    kind: str  # "torch_hub" | "folder"
    folder: str = ""  # for kind "folder": subfolder of the whisper cache

    @property
    def size(self) -> int:
        return sum(f.size for f in self.files)


_WHISPER_REV = "536b0662742c02347bc0e980a01041f333bce120"
_WHISPER_URL = f"https://huggingface.co/Systran/faster-whisper-small/resolve/{_WHISPER_REV}/"

MODELS: dict[str, Model] = {
    m.key: m
    for m in (
        Model(
            "separazione",
            "per separare gli strumenti",
            (
                ModelFile(
                    "https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/5c90dfd2-34c22ccb.th",
                    "5c90dfd2-34c22ccb.th",
                    54_996_327,
                ),
            ),
            "torch_hub",
        ),
        Model(
            "battute",
            "per trovare le battute",
            (
                ModelFile(
                    "https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/final0.ckpt",
                    "beat_this-final0.ckpt",
                    81_058_141,
                ),
            ),
            "torch_hub",
        ),
        Model(
            "testi",
            "per trascrivere la voce",
            (
                ModelFile(_WHISPER_URL + "config.json", "config.json", 2_370),
                ModelFile(_WHISPER_URL + "tokenizer.json", "tokenizer.json", 2_203_239),
                ModelFile(_WHISPER_URL + "vocabulary.txt", "vocabulary.txt", 459_861),
                ModelFile(_WHISPER_URL + "model.bin", "model.bin", 483_546_902),
            ),
            "folder",
            folder="faster-whisper-small",
        ),
    )
}


def _hub_dir(paths: Paths) -> Path:
    """torch.hub's checkpoint folder (``$TORCH_HOME/hub/checkpoints``)."""
    return Path(os.environ.get("TORCH_HOME") or paths.models) / "hub" / "checkpoints"


def model_dir(key: str, paths: Paths | None = None) -> Path:
    paths = paths or get_paths()
    m = MODELS[key]
    return _hub_dir(paths) if m.kind == "torch_hub" else paths.whisper / m.folder


def _legacy_whisper(paths: Paths) -> Path | None:
    """faster-whisper's own Hugging Face cache (development PCs before Phase 10)."""
    snaps = paths.whisper / "models--Systran--faster-whisper-small" / "snapshots"
    if snaps.is_dir():
        for snap in sorted(snaps.iterdir()):
            if all((snap / f.name).is_file() for f in MODELS["testi"].files):
                return snap
    return None


def location(key: str, paths: Paths | None = None) -> Path | None:
    """Where the model is on disk (file or folder), or None when it is missing."""
    paths = paths or get_paths()
    m = MODELS[key]
    folder = model_dir(key, paths)
    if all((folder / f.name).is_file() for f in m.files):
        return folder / m.files[0].name if m.kind == "torch_hub" else folder
    if key == "testi":
        return _legacy_whisper(paths)
    return None


def status(paths: Paths | None = None) -> list[dict]:
    paths = paths or get_paths()
    return [
        {
            "key": m.key,
            "label": m.label,
            "size": m.size,
            "present": location(m.key, paths) is not None,
        }
        for m in MODELS.values()
    ]


def missing(paths: Paths | None = None) -> list[Model]:
    paths = paths or get_paths()
    return [m for m in MODELS.values() if location(m.key, paths) is None]


def _missing_bytes(m: Model, paths: Paths) -> int:
    folder = model_dir(m.key, paths)
    return sum(f.size for f in m.files if not (folder / f.name).is_file())


def free_space(paths: Paths | None = None) -> int:
    """Free bytes on the disk of the models folder (its nearest existing parent)."""
    paths = paths or get_paths()
    return free_bytes(_hub_dir(paths))


def _check_space(need: int, paths: Paths) -> None:
    free = free_space(paths)
    if need and free < need + SPACE_MARGIN:
        raise ModelDownloadError(
            f"Spazio insufficiente per i modelli: servono {_mb(need + SPACE_MARGIN)}, "
            f"liberi {_mb(free)}. Libera spazio o scegli un'altra cartella di lavoro "
            "in Impostazioni → Cartelle."
        )


def ensure_all(progress: Progress | None = None, paths: Paths | None = None) -> list[str]:
    """Downloads every missing model, with one progress bar for all of them (by bytes).
    Returns the keys downloaded. Cancellable; a model downloaded before a cancel stays."""
    paths = paths or get_paths()
    todo = missing(paths)
    sizes = [_missing_bytes(m, paths) for m in todo]
    total = sum(sizes)
    _check_space(total, paths)
    total = total or 1
    done = 0
    for i, (m, size) in enumerate(zip(todo, sizes, strict=True), 1):
        label = f"Scarico il modello {m.label} ({i} di {len(todo)}, {_mb(m.size)})"
        step = progress.step(label, done / total, (done + size) / total) if progress else None
        _fetch(m, paths, (lambda got, n=size, s=step: s.update(got / n)) if step else None)
        done += size
    if progress and todo:
        progress.step("Modelli pronti", 1.0, 1.0)
    return [m.key for m in todo]


def ensure(key: str, progress: Progress | None = None, paths: Paths | None = None) -> Path:
    """Returns the model's location, downloading it first if needed (cancellable)."""
    paths = paths or get_paths()
    found = location(key, paths)
    if found is not None:
        return found
    m = MODELS[key]
    total = _missing_bytes(m, paths)
    _check_space(total, paths)

    def note(got: int) -> None:
        if progress is not None:
            pct = min(99, int(100 * got / total)) if total else 99
            progress.note(f"Scarico il modello {m.label}: {pct}% di {_mb(m.size)}")

    note(0)
    _fetch(m, paths, note)
    found = location(key, paths)
    if found is None:  # pragma: no cover - files checked in _fetch
        raise ModelDownloadError(f"Il modello {m.label} non è completo.")
    return found


def _fetch(m: Model, paths: Paths, on_bytes) -> None:
    """Downloads the model's missing files; ``on_bytes(n)`` gets the bytes received so far
    (of the missing files) and may raise Cancelled."""
    folder = model_dir(m.key, paths)
    folder.mkdir(parents=True, exist_ok=True)
    log.info("download del modello %s (%s) in %s", m.key, _mb(m.size), folder)
    done = 0
    for f in m.files:
        dest = folder / f.name
        if dest.is_file():
            continue
        _download(f, dest, (lambda got, base=done: on_bytes(base + got)) if on_bytes else None)
        done += f.size
    log.info("modello %s pronto", m.key)


def _url(f: ModelFile) -> str:
    mirror = os.environ.get(MIRROR_ENV, "").strip()
    return f"{mirror.rstrip('/')}/{f.name}" if mirror else f.url


def _download(f: ModelFile, dest: Path, note) -> None:
    part = dest.with_name(dest.name + ".part")
    url = _url(f)
    req = urllib.request.Request(url, headers={"User-Agent": "IsolaAux"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_S) as r, open(part, "wb") as out:
            got = 0
            while chunk := r.read(CHUNK):
                out.write(chunk)
                got += len(chunk)
                if note:
                    note(got)  # raises Cancelled when the user cancels
        size = part.stat().st_size
        if size != f.size:
            raise ModelDownloadError(
                f"Download incompleto ({_mb(size)} invece di {_mb(f.size)}): riprova."
            )
        os.replace(part, dest)
    except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as e:
        log.warning("download di %s non riuscito: %s", url, e)
        raise ModelDownloadError(
            "Non riesco a scaricare il modello: serve internet la prima volta. "
            "Controlla la connessione e riprova."
        ) from e
    finally:
        if part.exists():
            part.unlink(missing_ok=True)
