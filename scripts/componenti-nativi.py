"""Native libraries (.dll) of the packaged runtime: cleans them up, adds the license texts
that the Python wheels forget, and stops the package when something undeclared is inside.

The licenses declared by the Python packages say nothing about the programs inside their
wheels: PyAV ("BSD-3-Clause") ships x264 and x265, which are GPL. So:
1. removes what the app does not use (LEFT_OUT);
2. replaces the libsndfile of "soundfile" with ours (scripts/build-sndfile.ps1);
3. copies licenze/*.txt of this project into <runtime>/licenze;
4. every .dll left must be in KNOWN, and none may contain a GPL FFmpeg, x264 or x265.

Usage (by the build scripts):  .venv/Scripts/python.exe scripts/componenti-nativi.py dist/runtime
"""

from __future__ import annotations

import fnmatch
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SNDFILE = ROOT / "tools" / "libsndfile"
TEXTS = ROOT / "licenze"
SITE = Path("python") / "Lib" / "site-packages"

# Paths in site-packages never shipped (see isola_aux/slim.py; the Nvidia library is for
# graphics cards, the app works on the processor only)
LEFT_OUT = [
    "av",
    "av.libs",
    "av-*.dist-info",
    "lameenc*",
    "ctranslate2/cudnn*.dll",
]

# name of the .dll (without the hash added by the wheels) -> component and license
KNOWN = {
    "python3*.dll": "Python (PSF-2.0)",
    "vcruntime140*.dll": "Microsoft Visual C++ (ridistribuibile)",
    "msvcp140*.dll": "Microsoft Visual C++ (ridistribuibile)",
    "vcomp140.dll": "Microsoft Visual C++ (ridistribuibile)",
    "libcrypto-3*.dll": "OpenSSL, con Python (Apache-2.0)",
    "libssl-3*.dll": "OpenSSL, con Python (Apache-2.0)",
    "libffi-8.dll": "libffi, con Python (MIT)",
    "sqlite3.dll": "SQLite, con Python (pubblico dominio)",
    "tcl86t.dll": "Tcl/Tk, con Python (TCL)",
    "tk86t.dll": "Tcl/Tk, con Python (TCL)",
    "zlib1.dll": "zlib (Zlib)",
    "z.dll": "zlib, con h5py (Zlib)",
    "hdf5*.dll": "HDF5, con h5py (BSD-3-Clause)",
    "torch*.dll": "PyTorch (BSD-3-Clause), con Intel MKL",
    "c10.dll": "PyTorch (BSD-3-Clause)",
    "shm.dll": "PyTorch (BSD-3-Clause)",
    "fbgemm.dll": "FBGEMM, con PyTorch (BSD-3-Clause)",
    "asmjit.dll": "AsmJit, con PyTorch (Zlib)",
    "uv.dll": "libuv, con PyTorch (MIT)",
    "libiomp*.dll": "Intel OpenMP (licenza Intel)",
    "ctranslate2.dll": "CTranslate2 (MIT), con Intel MKL",
    "onnxruntime*.dll": "ONNX Runtime (MIT)",
    "libscipy_openblas*.dll": "OpenBLAS, con NumPy e SciPy (BSD-3-Clause)",
    "llvmlite.dll": "LLVM, con llvmlite (Apache-2.0 con eccezione LLVM)",
    "libsndfile_x64.dll": "libsndfile (LGPL-2.1-or-later), compilata da noi",
}

# text that only an undeclared GPL (or not redistributable) component contains
FORBIDDEN = {
    "FFmpeg GPL": rb"--enable-gpl|--enable-nonfree|GPL version 3 or later|nonfree and unredist",
    "x264": rb"--enable-libx264|x264 - core \d+",
    "x265": rb"--enable-libx265|x265 \[info\]|x265_encoder_open",
}
# our FFmpeg and its license texts are checked by tests/backend/test_ffmpeg_lgpl.py


def clean(site: Path) -> list[str]:
    """Remove LEFT_OUT from a site-packages folder; returns what was removed."""
    gone = []
    for pattern in LEFT_OUT:
        for path in sorted(site.glob(pattern)):
            shutil.rmtree(path) if path.is_dir() else path.unlink()
            gone.append(path.relative_to(site).as_posix())
    return gone


def _replace(source: Path, target: Path) -> None:
    """Copy over ``target`` as a new file: it may be a hard link shared with .venv."""
    target.unlink(missing_ok=True)
    shutil.copyfile(source, target)


def replace_sndfile(site: Path, built: Path = SNDFILE) -> None:
    source = built / "bin" / "libsndfile_x64.dll"
    if not source.is_file():
        raise SystemExit(f"{source} non trovata: eseguire scripts\\build-sndfile.ps1")
    target = site / "_soundfile_data"
    _replace(source, target / "libsndfile_x64.dll")
    _replace(built / "licenze" / "libsndfile-LGPL-2.1.txt", target / "COPYING")
    _replace(built / "COMPILAZIONE.txt", target / "COMPILAZIONE.txt")
    for text in (built / "licenze").glob("*-BSD.txt"):
        _replace(text, target / text.name)


def plain_name(name: str) -> str:
    """Without the hash that delvewheel adds: msvcp140-a4c2...6008.dll -> msvcp140.dll"""
    return re.sub(r"-[0-9a-f]{32}(?=\.dll$)", "", name.lower())


def problems(folder: Path) -> list[str]:
    """Undeclared or forbidden native libraries under ``folder``."""
    found = []
    for path in sorted(p for p in folder.rglob("*") if p.suffix.lower() in (".dll", ".pyd")):
        rel = path.relative_to(folder).as_posix()
        name = plain_name(path.name)
        if path.suffix.lower() == ".dll" and not any(fnmatch.fnmatch(name, k) for k in KNOWN):
            found.append(f"{rel}: libreria non dichiarata")
        data = path.read_bytes()
        found += [f"{rel}: contiene {w}" for w, rule in FORBIDDEN.items() if re.search(rule, data)]
    return found


def main() -> None:
    runtime = Path(sys.argv[1]).resolve()
    site = runtime / SITE
    if not site.is_dir():
        raise SystemExit(f"runtime non trovato: {site}")
    for name in clean(site):
        print(f"tolto dal pacchetto: {name}")
    replace_sndfile(site)
    shutil.copytree(TEXTS, runtime / "licenze", dirs_exist_ok=True)
    if found := problems(runtime / "python"):
        print("\n".join(found))
        raise SystemExit("librerie native da controllare: vedi KNOWN in componenti-nativi.py")
    count = sum(1 for _ in (runtime / "python").rglob("*.dll"))
    print(f"Librerie native controllate: {count}, tutte dichiarate")


if __name__ == "__main__":
    main()
