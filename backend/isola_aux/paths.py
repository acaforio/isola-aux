"""Single source of truth for every filesystem location used by the backend.

Resolution order for each location:
1. explicit environment variable (development: set by scripts/env.ps1;
   installed app: set by Electron from the user's settings.json);
2. ``settings.json`` pointed to by ``ISOLA_SETTINGS`` (installed app);
3. a folder next to the project root (development fallback).

No other module may hard-code a path.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class Paths:
    data: Path
    logs: Path
    temp: Path
    exports: Path
    cache: Path

    @property
    def models(self) -> Path:
        """Downloaded AI model weights (torch hub layout: ``hub/checkpoints``)."""
        return self.cache / "torch"

    @property
    def whisper(self) -> Path:
        """faster-whisper models (Hugging Face layout), downloaded on first use."""
        return self.cache / "whisper"

    @property
    def songs(self) -> Path:
        return self.data / "brani"

    @property
    def library_file(self) -> Path:
        """User playlists (``library.py``)."""
        return self.data / "libreria.json"

    def song(self, song_id: str) -> Path:
        if not song_id or any(c in song_id for c in "/\\:") or song_id in {".", ".."}:
            raise ValueError(f"invalid song id: {song_id!r}")
        return self.songs / song_id

    def ensure(self) -> Paths:
        for p in (self.data, self.logs, self.temp, self.exports, self.songs, self.cache):
            p.mkdir(parents=True, exist_ok=True)
        return self


def _settings() -> dict:
    settings_file = os.environ.get("ISOLA_SETTINGS")
    if settings_file and Path(settings_file).is_file():
        try:
            return json.loads(Path(settings_file).read_text(encoding="utf-8")).get("paths", {})
        except (OSError, json.JSONDecodeError):
            return {}
    return {}


def _pick(env_var: str, settings_key: str, default: Path, settings: dict) -> Path:
    value = os.environ.get(env_var) or settings.get(settings_key)
    return Path(value).expanduser().resolve() if value else default


def get_paths() -> Paths:
    s = _settings()
    data = _pick("ISOLA_DATA_DIR", "data", PROJECT_ROOT / "data", s)
    return Paths(
        data=data,
        logs=_pick("ISOLA_LOG_DIR", "logs", PROJECT_ROOT / "logs", s),
        temp=_pick("ISOLA_TEMP_DIR", "temp", PROJECT_ROOT / "temp", s),
        exports=_pick("ISOLA_EXPORT_DIR", "exports", data / "export", s),
        cache=_pick("ISOLA_CACHE_DIR", "cache", PROJECT_ROOT / ".cache", s),
    )


def use_model_cache(paths: Paths) -> None:
    """Point model downloads (torch hub, Hugging Face for faster-whisper) at our cache,
    unless already set (env.ps1 sets them in development)."""
    os.environ.setdefault("TORCH_HOME", str(paths.models))
    os.environ.setdefault("HF_HOME", str(paths.cache / "huggingface"))
