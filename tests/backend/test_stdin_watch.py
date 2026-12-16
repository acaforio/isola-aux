"""The backend exits when Electron closes its stdin, without blocking other threads."""

import subprocess
import sys
import time
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[2] / "backend"

SCRIPT = """
import sys, time
sys.path.insert(0, {backend!r})
from isola_aux.__main__ import _exit_when_parent_closes_stdin
_exit_when_parent_closes_stdin()
time.sleep(0.3)
t = time.time()
import scipy.special, scipy.ndimage  # compiled modules: hung with a pending read on stdin
print("import ok", round(time.time() - t, 1), flush=True)
time.sleep(60)
"""


def test_watcher_does_not_block_imports_and_exits_on_eof():
    proc = subprocess.Popen(
        [sys.executable, "-c", SCRIPT.format(backend=str(BACKEND))],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    try:
        line = proc.stdout.readline()  # blocks until the import is done (or the test times out)
        assert line.startswith("import ok")
        proc.stdin.write("ignored\n")
        proc.stdin.flush()
        time.sleep(0.8)
        assert proc.poll() is None  # data on stdin is not EOF
        t = time.time()
        proc.stdin.close()
        assert proc.wait(timeout=10) == 0
        assert time.time() - t < 5
    finally:
        if proc.poll() is None:
            proc.kill()
