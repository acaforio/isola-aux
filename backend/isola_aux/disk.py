"""Free disk space: checks made before writing big files (models, imported songs)."""

from __future__ import annotations

import shutil
from pathlib import Path

# free space always left on the disk after a download or an import
SPACE_MARGIN = 200_000_000
# a song on disk (original + 5 stems in FLAC): 350-520 KB/s measured on real songs,
# estimated with some room (uncompressed it would be ~1 MB/s)
SONG_BYTES_PER_SECOND = 640 * 1024


def free_bytes(where: Path) -> int:
    """Free bytes on the disk of ``where`` (its nearest existing parent)."""
    where = Path(where)
    while not where.exists() and where.parent != where:
        where = where.parent
    return shutil.disk_usage(where).free


def mb(n: float) -> str:
    """A size as Windows shows it (1 MB = 1024 x 1024 bytes)."""
    return f"{n / 1048576:.0f} MB"


def song_bytes(duration_s: float) -> int:
    """Estimated space taken by an imported song of that length."""
    return int(max(duration_s, 0.0) * SONG_BYTES_PER_SECOND)
