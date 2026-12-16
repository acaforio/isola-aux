"""Packages without traces of this PC (scripts/compila-neutro.py)."""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
from pathlib import Path

import pytest
from isola_aux.paths import PROJECT_ROOT

spec = importlib.util.spec_from_file_location(
    "compila_neutro", PROJECT_ROOT / "scripts" / "compila-neutro.py"
)
neutro = importlib.util.module_from_spec(spec)
spec.loader.exec_module(neutro)


@pytest.fixture
def runtime(tmp_path) -> Path:
    """A small runtime compiled in place, as uv does: the .pyc carry the full path."""
    pkg = tmp_path / "runtime" / "backend" / "pacco"
    pkg.mkdir(parents=True)
    (pkg / "__init__.py").write_text("def where():\n    return where.__code__.co_filename\n")
    (pkg / "modello.py").write_text("questo non e' python {{ x }}\n")
    neutro.py_compile.compile(str(pkg / "__init__.py"))
    return tmp_path / "runtime"


def _pyc(runtime: Path) -> Path:
    source = runtime / "backend" / "pacco" / "__init__.py"
    return Path(importlib.util.cache_from_source(str(source)))


def test_compiled_files_lose_the_path_of_this_pc(runtime, tmp_path):
    patterns = neutro.traces(tmp_path, tmp_path)
    assert neutro.files_with_traces(runtime, patterns)  # before: the path is there
    stale = _pyc(runtime).with_name("sparito.cpython-311.pyc")
    stale.write_bytes(b"x")

    count, invalid = neutro.recompile(runtime, workers=1)

    assert (count, invalid) == (2, ["backend/pacco/modello.py"])
    assert neutro.files_with_traces(runtime, patterns) == []
    assert not stale.exists()


def test_neutral_files_are_used_even_when_the_zip_changes_the_dates(runtime):
    neutro.recompile(runtime, workers=1)
    source = runtime / "backend" / "pacco" / "__init__.py"
    os.utime(source, (1_000_000_000, 1_000_000_000))
    before = _pyc(runtime).read_bytes()
    out = subprocess.run(
        [sys.executable, "-v", "-c", "import pacco; print(pacco.where())"],
        cwd=runtime / "backend", capture_output=True, text=True, check=True,
    )  # fmt: skip
    # the real path comes back at import time (error messages, caches), nothing recompiled
    assert Path(out.stdout.strip()) == source
    assert "matches" in out.stderr and _pyc(runtime).read_bytes() == before


def test_a_changed_source_is_compiled_again(runtime):
    neutro.recompile(runtime, workers=1)
    first = _pyc(runtime).read_bytes()
    neutro.recompile(runtime, workers=1)
    assert _pyc(runtime).read_bytes() == first
    source = runtime / "backend" / "pacco" / "__init__.py"
    source.write_text("VALUE = 1\n")
    neutro.recompile(runtime, workers=1)
    assert _pyc(runtime).read_bytes() != first


def test_traces_are_found_in_every_writing(tmp_path):
    root, home = Path(r"D:\Cartella\Mia"), Path(r"C:\Users\Tizio")
    for i, data in enumerate(
        [rb"x d:/cartella/mia/a", rb"D:\\Cartella\\Mia", "C:\\Users\\TIZIO".encode("utf-16-le")]
    ):
        (tmp_path / f"{i}.bin").write_bytes(data)
    (tmp_path / "pulito.bin").write_bytes(rb"C:\Users\altro")
    assert neutro.files_with_traces(tmp_path, neutro.traces(root, home)) == [
        "0.bin", "1.bin", "2.bin",
    ]  # fmt: skip
