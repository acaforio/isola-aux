"""Entry points.

python -m isola_aux serve [--port 8766] [--watch-stdin]
                                                 start the local API
python -m isola_aux importa <file|url> [--senza-separazione]
                                                 process one source in the terminal
"""

from __future__ import annotations

import argparse
import logging
import multiprocessing
import os
import sys
import threading
import time

from .logging_setup import setup_logging
from .paths import get_paths, use_model_cache
from .processing import process_source
from .progress import Progress


def _cmd_serve(args: argparse.Namespace) -> int:
    import uvicorn

    from .api import create_app

    paths = get_paths().ensure()
    use_model_cache(paths)
    setup_logging(paths)
    if args.watch_stdin:
        _exit_when_parent_closes_stdin()
    uvicorn.run(create_app(paths), host="127.0.0.1", port=args.port, log_level="warning")
    return 0


def _exit_when_parent_closes_stdin() -> None:
    """Electron keeps our stdin open: EOF means the app is gone (even after a crash)."""

    def watch() -> None:
        try:
            if sys.platform == "win32" and _pipe_handle() is not None:
                _poll_pipe_until_closed()
            else:
                while sys.stdin.read(1024):
                    pass
        finally:
            logging.getLogger(__name__).info("stdin chiuso: il backend si arresta")
            os._exit(0)

    threading.Thread(target=watch, name="stdin-watch", daemon=True).start()


def _pipe_handle() -> int | None:
    """Windows handle of stdin when it is a pipe, else None."""
    import ctypes
    import msvcrt

    try:
        handle = msvcrt.get_osfhandle(sys.stdin.fileno())
    except (OSError, ValueError, AttributeError):
        return None
    avail = ctypes.c_ulong(0)
    ok = ctypes.windll.kernel32.PeekNamedPipe(
        ctypes.c_void_p(handle), None, 0, None, ctypes.byref(avail), None
    )
    return handle if ok else None


def _poll_pipe_until_closed(interval: float = 0.5) -> None:
    """Waits for the parent to close the pipe without a pending read.

    On Windows a synchronous read left pending on a pipe blocks every other thread
    that loads a DLL (the C runtime of the DLL queries the standard handles): loading
    scipy for the chord analysis hung the backend. PeekNamedPipe never blocks.
    """
    import ctypes

    handle = _pipe_handle()
    fd = sys.stdin.fileno()
    avail = ctypes.c_ulong(0)
    peek = ctypes.windll.kernel32.PeekNamedPipe
    while peek(ctypes.c_void_p(handle), None, 0, None, ctypes.byref(avail), None):
        if avail.value and not os.read(fd, avail.value):
            return
        time.sleep(interval)


def _cmd_importa(args: argparse.Namespace) -> int:
    paths = get_paths().ensure()
    use_model_cache(paths)
    setup_logging(paths, logging.WARNING)
    t0 = time.perf_counter()
    state = {"step": ""}

    def show(value: float, step: str) -> None:
        if step != state["step"]:
            state["step"] = step
            sys.stdout.write("\n")
        sys.stdout.write(f"\r  {step:<14} {value * 100:5.1f}%")
        sys.stdout.flush()

    song_id = process_source(
        args.sorgente, paths, Progress(show), separate=not args.senza_separazione
    )
    print(f"\nFatto in {time.perf_counter() - t0:.0f}s: {paths.song(song_id)}")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="isola_aux")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("serve", help="avvia l'API locale")
    s.add_argument("--port", type=int, default=8766)
    s.add_argument("--watch-stdin", action="store_true", help="esce quando stdin si chiude")
    s.set_defaults(func=_cmd_serve)
    i = sub.add_parser("importa", help="importa e separa un brano (file o link)")
    i.add_argument("sorgente")
    i.add_argument("--senza-separazione", action="store_true")
    i.set_defaults(func=_cmd_importa)
    args = ap.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    # the export stretches long songs in a child process: needed once frozen (Phase 10)
    multiprocessing.freeze_support()
    raise SystemExit(main())
