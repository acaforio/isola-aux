"""AI models: presence, download on first use with progress, errors, cancellation."""

from __future__ import annotations

import threading
from pathlib import Path

import pytest
from isola_aux import models
from isola_aux.paths import Paths
from isola_aux.progress import Cancelled, Progress


@pytest.fixture
def hub(paths: Paths, monkeypatch) -> Path:
    monkeypatch.setenv("TORCH_HOME", str(paths.cache / "torch"))
    return paths.cache / "torch" / "hub" / "checkpoints"


def _source(tmp_path: Path, name: str, size: int) -> models.ModelFile:
    src = tmp_path / "server" / name
    src.parent.mkdir(parents=True, exist_ok=True)
    src.write_bytes(bytes(range(256)) * (size // 256) + bytes(size % 256))
    return models.ModelFile(src.as_uri(), name, size)


def _fake(monkeypatch, key: str, kind: str, *files: models.ModelFile, folder: str = "") -> None:
    fake = dict(models.MODELS)
    fake[key] = models.Model(key, "di prova", tuple(files), kind, folder)
    monkeypatch.setattr(models, "MODELS", fake)


def _recorder() -> tuple[Progress, list[str]]:
    labels: list[str] = []
    return Progress(lambda _v, s: labels.append(s)), labels


def test_catalogue_points_where_the_libraries_look(paths: Paths, hub: Path):
    assert models.model_dir("separazione", paths) == hub
    assert models.model_dir("battute", paths) == hub
    assert models.model_dir("testi", paths) == paths.whisper / "faster-whisper-small"
    assert {m["key"] for m in models.status(paths)} == {"separazione", "battute", "testi"}
    assert not any(m["present"] for m in models.status(paths))
    sizes = {m["key"]: m["size"] for m in models.status(paths)}
    assert sizes["testi"] > 400e6 and sizes["separazione"] > 50e6


def test_download_with_progress_then_present(tmp_path, paths: Paths, hub: Path, monkeypatch):
    monkeypatch.setattr(models, "CHUNK", 4096)
    f = _source(tmp_path, "modello.th", 50_000)
    _fake(monkeypatch, "separazione", "torch_hub", f)
    progress, labels = _recorder()
    where = models.ensure("separazione", progress, paths)
    assert where == hub / "modello.th"
    assert where.read_bytes() == (tmp_path / "server" / "modello.th").read_bytes()
    assert labels[0].startswith("Scarico il modello di prova: 0%")
    assert any("%" in s and not s.startswith("Scarico il modello di prova: 0%") for s in labels)
    assert not list(hub.glob("*.part"))
    # second time: no download, no label
    progress, labels = _recorder()
    assert models.ensure("separazione", progress, paths) == where
    assert labels == []
    assert next(m for m in models.status(paths) if m["key"] == "separazione")["present"]


def test_folder_model_and_legacy_whisper_cache(tmp_path, paths: Paths, monkeypatch):
    a, b = _source(tmp_path, "config.json", 10), _source(tmp_path, "model.bin", 3000)
    _fake(monkeypatch, "testi", "folder", a, b, folder="faster-whisper-small")
    assert models.location("testi", paths) is None
    # the faster-whisper cache of a development PC counts as present
    snap = paths.whisper / "models--Systran--faster-whisper-small" / "snapshots" / "abc"
    snap.mkdir(parents=True)
    (snap / "config.json").write_text("{}")
    assert models.location("testi", paths) is None  # model.bin missing
    (snap / "model.bin").write_bytes(b"x")
    assert models.location("testi", paths) == snap
    (snap / "model.bin").unlink()
    assert models.ensure("testi", None, paths) == paths.whisper / "faster-whisper-small"


def test_no_internet_gives_a_clear_message(paths: Paths, hub: Path, monkeypatch):
    bad = models.ModelFile("http://127.0.0.1:9/nessuno.th", "nessuno.th", 10)
    _fake(monkeypatch, "battute", "torch_hub", bad)
    with pytest.raises(models.ModelDownloadError, match="serve internet"):
        models.ensure("battute", None, paths)
    assert not list(hub.glob("*"))


def test_incomplete_download_is_refused(tmp_path, paths: Paths, hub: Path, monkeypatch):
    f = _source(tmp_path, "corto.th", 100)
    _fake(monkeypatch, "battute", "torch_hub", models.ModelFile(f.url, f.name, 999))
    with pytest.raises(models.ModelDownloadError, match="incompleto"):
        models.ensure("battute", None, paths)
    assert not list(hub.glob("*"))


def test_cancel_leaves_nothing(tmp_path, paths: Paths, hub: Path, monkeypatch):
    monkeypatch.setattr(models, "CHUNK", 1024)
    f = _source(tmp_path, "grande.th", 100_000)
    _fake(monkeypatch, "separazione", "torch_hub", f)
    cancel = threading.Event()
    seen = []

    def on(_v, label):
        seen.append(label)
        if len(seen) == 3:
            cancel.set()

    with pytest.raises(Cancelled):
        models.ensure("separazione", Progress(on, cancel), paths)
    assert not list(hub.glob("*"))


def test_child_progress_passes_labels_up():
    got: list[tuple[float, str]] = []
    parent = Progress(lambda v, s: got.append((round(v, 3), s))).step("Testi", 0.0, 1.0)
    child = parent.child(0.5, 1.0)
    child.update(0.5)
    child.note("Scarico il modello")
    child.update(1.0)
    assert got[-3:] == [(0.75, "Testi"), (0.75, "Scarico il modello"), (1.0, "Testi")]


def _three(tmp_path: Path, monkeypatch) -> dict[str, models.Model]:
    """A small fake catalogue with the real keys and kinds."""
    cat = {
        "separazione": models.Model(
            "separazione", "A", (_source(tmp_path, "a.th", 30_000),), "torch_hub"
        ),
        "battute": models.Model(
            "battute", "B", (_source(tmp_path, "b.ckpt", 10_000),), "torch_hub"
        ),
        "testi": models.Model(
            "testi",
            "C",
            (_source(tmp_path, "config.json", 100), _source(tmp_path, "model.bin", 60_000)),
            "folder",
            "faster-whisper-small",
        ),
    }
    monkeypatch.setattr(models, "MODELS", cat)
    monkeypatch.setattr(models, "CHUNK", 4096)
    return cat


def test_ensure_all_downloads_everything_with_one_bar(tmp_path, paths: Paths, hub, monkeypatch):
    _three(tmp_path, monkeypatch)
    seen: list[tuple[float, str]] = []
    done = models.ensure_all(Progress(lambda v, s: seen.append((v, s))), paths)
    assert done == ["separazione", "battute", "testi"]
    assert models.missing(paths) == []
    values = [v for v, _ in seen]
    assert values == sorted(values) and values[-1] == 1.0  # one bar that only moves forward
    labels = [s for _, s in seen]
    assert any(s.startswith("Scarico il modello A (1 di 3") for s in labels)
    assert any(s.startswith("Scarico il modello C (3 di 3") for s in labels)
    # bar position follows the bytes: model A is 30k of 100.1k
    a_end = max(v for v, s in seen if s.startswith("Scarico il modello A"))
    assert abs(a_end - 30_000 / 100_100) < 1e-6
    # nothing left to do: no download, empty result
    assert models.ensure_all(None, paths) == []


def test_ensure_all_only_what_is_missing(tmp_path, paths: Paths, hub, monkeypatch):
    _three(tmp_path, monkeypatch)
    hub.mkdir(parents=True)
    (hub / "a.th").write_bytes(b"x")
    assert [m.key for m in models.missing(paths)] == ["battute", "testi"]
    assert models.ensure_all(None, paths) == ["battute", "testi"]
    assert (hub / "a.th").read_bytes() == b"x"


def test_cancel_keeps_the_models_already_downloaded(tmp_path, paths: Paths, hub, monkeypatch):
    _three(tmp_path, monkeypatch)
    cancel = threading.Event()

    def on(_v, label):
        if label.startswith("Scarico il modello B"):
            cancel.set()

    with pytest.raises(Cancelled):
        models.ensure_all(Progress(on, cancel), paths)
    assert (hub / "a.th").is_file()
    assert sorted(p.name for p in hub.iterdir()) == ["a.th"]  # no .part of B
    assert [m.key for m in models.missing(paths)] == ["battute", "testi"]


def test_not_enough_space_is_refused_before_downloading(tmp_path, paths: Paths, hub, monkeypatch):
    _three(tmp_path, monkeypatch)
    monkeypatch.setattr(models, "free_space", lambda _p=None: 1000)
    with pytest.raises(models.ModelDownloadError, match="Spazio insufficiente"):
        models.ensure_all(None, paths)
    with pytest.raises(models.ModelDownloadError, match="Spazio insufficiente"):
        models.ensure("battute", None, paths)
    assert not hub.exists() or not list(hub.iterdir())


def test_mirror_replaces_the_addresses(tmp_path, paths: Paths, hub, monkeypatch):
    cat = _three(tmp_path, monkeypatch)
    mirror = tmp_path / "copia"
    mirror.mkdir()
    for m in cat.values():
        for f in m.files:
            (mirror / f.name).write_bytes((tmp_path / "server" / f.name).read_bytes())
    # original addresses unreachable: only the mirror can work
    broken = {
        k: models.Model(
            m.key,
            m.label,
            tuple(models.ModelFile("http://127.0.0.1:9/x", f.name, f.size) for f in m.files),
            m.kind,
            m.folder,
        )
        for k, m in cat.items()
    }
    monkeypatch.setattr(models, "MODELS", broken)
    monkeypatch.setenv(models.MIRROR_ENV, mirror.as_uri() + "/")
    assert models.ensure_all(None, paths) == ["separazione", "battute", "testi"]
