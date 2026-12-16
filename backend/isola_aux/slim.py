"""Third-party libraries left out on purpose, so that the packages stay free of GPL parts.

- ``av`` (PyAV): its wheel carries an FFmpeg with x264 and x265 (GPL). faster-whisper uses it
  only to read audio files; we always pass it samples already decoded by our own FFmpeg.
- ``lameenc``: a second copy of LAME (LGPL). Demucs uses it only to write MP3 files, which
  here is the work of ``pipeline/export.py``.

Both are in ``exclude-dependencies`` of pyproject.toml. The libraries that import them at
load time find an empty module: call ``install_placeholders`` before importing them.
"""

from __future__ import annotations

import importlib.util
import sys
import types

LEFT_OUT = ("av", "lameenc")


def _unavailable(name: str):
    def missing(attribute: str):
        # dunder lookups (inspect, import machinery) must behave as on any module
        if attribute.startswith("__"):
            raise AttributeError(attribute)
        raise RuntimeError(f"la libreria '{name}' non è inclusa in Isola Aux")

    return missing


def install_placeholders() -> None:
    for name in LEFT_OUT:
        if name in sys.modules or importlib.util.find_spec(name) is not None:
            continue
        module = types.ModuleType(name)
        module.__getattr__ = _unavailable(name)  # type: ignore[method-assign]
        sys.modules[name] = module
