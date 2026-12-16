"""Optional extensions: modules on the import path that add functions to the app, which runs
without any of them.

The only slot today is ``isola_link`` (import from a link). It provides ``is_link(text)``
and ``download(url, paths, progress)`` (-> audio file in temp, info dict), and may provide
``setup(app)`` to add API routes.
"""

from __future__ import annotations

import importlib
import logging
from functools import cache
from types import ModuleType

log = logging.getLogger(__name__)

LINK = "isola_link"


@cache
def _load(name: str) -> ModuleType | None:
    try:
        return importlib.import_module(name)
    except ImportError as exc:
        if exc.name != name:  # the extension is there but something it needs is missing
            log.warning("estensione %s non caricata: %s", name, exc)
        return None


def link() -> ModuleType | None:
    """The link extension, or None."""
    return _load(LINK)


def features() -> dict[str, bool]:
    """What the UI may offer besides the public functions."""
    return {"link": link() is not None}


def setup(app) -> None:
    """Lets each extension present add its own API routes."""
    for ext in (link(),):
        if ext is not None and hasattr(ext, "setup"):
            ext.setup(app)
