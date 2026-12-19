"""Native libraries of the packages: nothing GPL, nothing undeclared."""

from __future__ import annotations

import importlib.util
import subprocess
import sys
import tomllib

import pytest
from isola_aux.paths import PROJECT_ROOT


def _load():
    path = PROJECT_ROOT / "scripts" / "componenti-nativi.py"
    spec = importlib.util.spec_from_file_location("componenti_nativi", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


nat = _load()


def test_undeclared_library_is_reported(tmp_path):
    (tmp_path / "misteriosa.dll").write_bytes(b"MZ")
    (tmp_path / "msvcp140-a4c2229bdc2a2a630acdc095b4d86008.dll").write_bytes(b"MZ")
    assert nat.problems(tmp_path) == ["misteriosa.dll: libreria non dichiarata"]


@pytest.mark.parametrize(
    "content",
    [
        b"--enable-gpl --enable-libx264",
        b"x264 - core 164",
        b"x265 [info]: build",
        b"--enable-nonfree",
    ],
)
def test_gpl_parts_are_found_even_in_known_names(tmp_path, content):
    (tmp_path / "torch_cpu.dll").write_bytes(b"MZ\0" + content + b"\0")
    assert nat.problems(tmp_path)


def test_clean_removes_what_never_ships(tmp_path):
    for name in ("av", "av.libs", "av-18.1.1.dist-info", "avro", "ctranslate2"):
        (tmp_path / name).mkdir()
    (tmp_path / "ctranslate2" / "cudnn64_9.dll").write_bytes(b"")
    (tmp_path / "ctranslate2" / "ctranslate2.dll").write_bytes(b"")
    nat.clean(tmp_path)
    left = {p.relative_to(tmp_path).as_posix() for p in tmp_path.rglob("*")}
    assert left == {"avro", "ctranslate2", "ctranslate2/ctranslate2.dll"}


def test_replacing_libsndfile_never_touches_hard_linked_files(tmp_path):
    # the files of a package may be hard links to .venv and to the cache
    built = tmp_path / "built"
    (built / "bin").mkdir(parents=True)
    (built / "licenze").mkdir()
    (built / "bin" / "libsndfile_x64.dll").write_bytes(b"ours")
    (built / "licenze" / "libsndfile-LGPL-2.1.txt").write_text("LGPL")
    (built / "COMPILAZIONE.txt").write_text("info")
    shared = tmp_path / "shared.dll"
    shared.write_bytes(b"original")
    data = tmp_path / "site" / "_soundfile_data"
    data.mkdir(parents=True)
    (data / "libsndfile_x64.dll").hardlink_to(shared)
    nat.replace_sndfile(tmp_path / "site", built)
    assert (data / "libsndfile_x64.dll").read_bytes() == b"ours"
    assert shared.read_bytes() == b"original"


def test_lockfile_leaves_out_the_libraries():
    # the packages are built from uv.lock (uv warns that uv.toml wins over [tool.uv])
    lock = tomllib.loads((PROJECT_ROOT / "uv.lock").read_text(encoding="utf-8"))
    assert not {p["name"] for p in lock["package"]} & {"av", "lameenc"}


def test_installed_environment_has_no_gpl_library():
    site = PROJECT_ROOT / ".venv" / "Lib" / "site-packages"
    for name in ("av", "av.libs"):
        assert not (site / name).exists()


def test_demucs_and_whisper_load_without_the_left_out_libraries():
    code = (
        f"import sys; sys.path.insert(0, {str(PROJECT_ROOT / 'backend')!r});"
        "from isola_aux.slim import install_placeholders; install_placeholders();"
        "import demucs.pretrained, demucs.apply, faster_whisper, av\n"
        "try:\n    av.open\nexcept RuntimeError as e:\n    print('ok', e)"
    )
    done = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=300)
    assert done.stdout.startswith("ok"), done.stderr[-1500:]
