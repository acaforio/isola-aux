"""Recompiles the Python files of the packaged runtime without traces of this PC.

A .pyc remembers the full path of its source: compiled in dist/runtime, every file would
carry the folder of this PC. Here the paths become relative ("python/Lib/os.py"); on the
user's PC Python replaces them with the real ones while importing. The files are marked
"unchecked hash": Python trusts them without comparing dates (a .zip rounds dates to two
seconds, so the date check would discard half of them and slow down the first start).

At the end every file of the runtime is searched for this project's folder and for the
Windows user folder: if any trace is left the script fails, and so does the package.

Usage (by the build scripts):  .venv/Scripts/python.exe scripts/compila-neutro.py dist/runtime
Files already neutral are not compiled again.
"""

from __future__ import annotations

import importlib.util
import marshal
import py_compile
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
UNCHECKED = py_compile.PycInvalidationMode.UNCHECKED_HASH


def traces(root: Path = ROOT, home: Path | None = None) -> list[bytes]:
    """Lower-case byte patterns that reveal this PC (UTF-8 and UTF-16, both slashes)."""
    home = home or Path.home()
    found: set[bytes] = set()
    for folder in (str(root), str(home)):
        for text in (folder, folder.replace("\\", "/"), folder.replace("\\", "\\\\")):
            found |= {text.lower().encode(), text.lower().encode("utf-16-le")}
    return sorted(found)


def is_neutral(pyc: Path, source: Path, label: str) -> bool:
    """Already compiled by this script from this very source."""
    try:
        data = pyc.read_bytes()
        if data[:4] != importlib.util.MAGIC_NUMBER or data[4:8] != b"\x01\0\0\0":
            return False
        if data[8:16] != importlib.util.source_hash(source.read_bytes()):
            return False
        return marshal.loads(data[16:]).co_filename == label
    except (OSError, ValueError, EOFError, TypeError):
        return False


def compile_one(job: tuple[str, str]) -> str | None:
    """Compile a source; returns its label when it cannot be compiled."""
    path, label = job
    source = Path(path)
    pyc = Path(importlib.util.cache_from_source(path))
    if is_neutral(pyc, source, label):
        return None
    try:
        py_compile.compile(path, str(pyc), dfile=label, doraise=True, invalidation_mode=UNCHECKED)
    except (py_compile.PyCompileError, UnicodeDecodeError):
        # templates and samples that are not valid Python: never imported
        pyc.unlink(missing_ok=True)
        return label
    return None


def recompile(runtime: Path, workers: int | None = None) -> tuple[int, list[str]]:
    """Compile every source under ``runtime``; returns how many and the invalid ones."""
    jobs = [(str(p), p.relative_to(runtime).as_posix()) for p in sorted(runtime.rglob("*.py"))]
    wanted = {Path(importlib.util.cache_from_source(p)) for p, _ in jobs}
    for pyc in runtime.rglob("*.pyc"):
        if pyc.parent.name == "__pycache__" and pyc not in wanted:
            pyc.unlink()
    if workers == 1 or len(jobs) < 50:
        results = [compile_one(j) for j in jobs]
    else:
        with ProcessPoolExecutor(workers) as pool:
            results = list(pool.map(compile_one, jobs, chunksize=50))
    return len(jobs), [r for r in results if r]


def files_with_traces(folder: Path, patterns: list[bytes]) -> list[str]:
    bad = []
    for path in sorted(folder.rglob("*")):
        if path.is_file():
            data = path.read_bytes().lower()
            if any(p in data for p in patterns):
                bad.append(path.relative_to(folder).as_posix())
    return bad


def main() -> int:
    runtime = Path(sys.argv[1]).resolve()
    if not runtime.is_dir():
        print(f"cartella non trovata: {runtime}")
        return 1
    count, invalid = recompile(runtime)
    print(f"File Python con percorsi neutri: {count - len(invalid)}")
    for label in invalid:
        print(f"  non compilabile (mai importato): {label}")
    bad = files_with_traces(runtime, traces())
    if bad:
        print(f"ATTENZIONE: {len(bad)} file contengono percorsi di questo PC:")
        for name in bad[:20]:
            print(f"  {name}")
        return 1
    print("Nessun percorso di questo PC nel runtime")
    return 0


if __name__ == "__main__":
    sys.exit(main())
