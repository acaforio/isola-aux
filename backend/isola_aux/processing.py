"""Full processing chain for one source (file path or URL):
import -> separate -> peaks.

Beats and chords are not computed here: the user asks for them inside the song
(``analyze``, job "analisi"), so a new song is ready as soon as it is separated."""

from __future__ import annotations

import logging
import re
import shutil
from pathlib import Path

from . import extensions
from .analysis import read_analysis
from .library import clear_analysis
from .paths import Paths, use_model_cache
from .pipeline import beats, chords, importa, lyrics, peaks, separa
from .progress import Cancelled, Progress
from .song import read_meta, write_meta

log = logging.getLogger(__name__)

# Global progress ranges per step (i5-7600K: separation ~2-3 min)
RANGES_FILE = {
    "importazione": (0.0, 0.05),
    "separazione": (0.05, 0.97),
    "forme d'onda": (0.97, 1),
}
# an address on the web (imported only by the link extension, if any)
WEB_RE = re.compile(r"^https?://", re.IGNORECASE)

RANGES_URL = {
    "download": (0.0, 0.10),
    "importazione": (0.10, 0.14),
    "separazione": (0.14, 0.97),
    "forme d'onda": (0.97, 1),
}
# share of a full analysis taken by the beats (~10-15 s; chords ~10 s)
BEATS_SHARE = 0.55


def _use_thumbnail(folder: Path, thumbnail: Path | None) -> None:
    """Use the downloaded video thumbnail as cover when the audio has none."""
    if not thumbnail or not thumbnail.is_file():
        return
    meta = read_meta(folder)
    if meta.get("has_cover"):
        return
    shutil.copyfile(thumbnail, folder / "cover.jpg")
    meta["has_cover"] = True
    write_meta(folder, meta)


def process_source(
    source: str,
    paths: Paths,
    progress: Progress,
    separate: bool = True,
    on_song_created=None,
) -> str:
    """Run the whole chain. Returns the song id. ``on_song_created(song_id)`` is called
    as soon as the song folder exists (lets the job manager link job and song)."""
    source = source.strip().strip('"')
    link = extensions.link()
    if link is not None and link.is_link(source):
        ranges = RANGES_URL
        progress.step("download", *ranges["download"])
        file, info = link.download(source, paths, progress)
        try:
            progress.step("importazione", *ranges["importazione"])
            song_id = importa.import_file(
                file,
                paths,
                progress,
                source=info["source"],
                title=info["title"],
                artist=info["artist"],
            )
            _use_thumbnail(paths.song(song_id), info.get("thumbnail"))
        finally:
            shutil.rmtree(file.parent, ignore_errors=True)
    else:
        if WEB_RE.match(source):
            raise ValueError("Questa versione di Isola Aux importa solo file dal computer.")
        ranges = RANGES_FILE
        progress.step("importazione", *ranges["importazione"])
        song_id = importa.import_file(Path(source), paths, progress)

    if on_song_created:
        on_song_created(song_id)
    folder = paths.song(song_id)
    if separate:
        progress.step("separazione", *ranges["separazione"])
        separa.separate_song(folder, progress)
    progress.step("forme d'onda", *ranges["forme d'onda"])
    peaks.build_peaks(folder, progress)
    progress.update(1.0)
    return song_id


def analyze(
    folder: Path,
    paths: Paths,
    progress: Progress,
    start: float = 0.0,
    end: float = 1.0,
    only_missing: bool = False,
    do_beats: bool = True,
    do_chords: bool = True,
    method: str = chords.DEFAULT_METHOD,
) -> dict[str, bool]:
    """Beats, then chords and key (snapped to the beats), as asked by the user.

    With ``only_missing`` a step whose result is already there is skipped. A failure
    (e.g. beat model not downloadable offline) is logged and the other step still
    runs. Returns which of the asked steps succeeded."""
    use_model_cache(paths)
    mid = start + (end - start) * (BEATS_SHARE if do_beats and do_chords else 1.0)
    if not do_beats:
        mid = start
    done = {"beats": not do_beats, "chords": not do_chords}
    has_beats = bool(((read_analysis(folder) or {}).get("beats") or {}).get("times"))
    if not do_beats:
        pass
    elif only_missing and has_beats:
        done["beats"] = True
    else:
        progress.step("battute", start, mid)
        try:
            beats.analyze_beats(folder, progress)
            done["beats"] = True
        except Cancelled:
            raise
        except Exception:
            log.exception("analisi delle battute non riuscita per %s", folder.name)
    if not do_chords:
        return done
    if only_missing and not chords.needs_chords(folder):
        done["chords"] = True
        return done
    progress.step("accordi", mid, end)
    try:
        chords.analyze_chords(folder, progress, method)
        done["chords"] = True
    except Cancelled:
        raise
    except Exception:
        log.exception("analisi degli accordi non riuscita per %s", folder.name)
    return done


def previous_analysis(folder: Path) -> dict[str, object]:
    """What the song had been analysed for: the default choices of a regeneration."""
    data = read_analysis(folder) or {}
    method = (data.get("chords") or {}).get("method")
    return {
        "beats": bool((data.get("beats") or {}).get("times")),
        "chords": bool(data.get("chords")),
        "lyrics": bool((data.get("lyrics") or {}).get("lines")),
        "method": method if method in chords.METHODS else chords.DEFAULT_METHOD,
    }


def regenerate(
    folder: Path,
    paths: Paths,
    progress: Progress,
    do_analysis: bool = True,
    do_lyrics: bool = False,
    method: str | None = None,
) -> dict[str, bool]:
    """Start the song again from ``original.flac``: separation and waveforms, then (if
    asked) beats, chords and lyrics. Every previous analysis is dropped, the user's
    corrections included.

    The old stems stay until the new ones are written, so a cancelled or failed
    separation leaves the song as it was."""
    use_model_cache(paths)
    if not (folder / "original.flac").is_file():
        raise FileNotFoundError("manca l'audio originale del brano: non si può rigenerare")
    method = method if method in chords.METHODS else previous_analysis(folder)["method"]
    shares = [("separazione", 1.0), ("forme d'onda", 0.02)]
    if do_analysis:
        shares.append(("analisi", 0.12))
    if do_lyrics:
        shares.append(("testo", 0.08))
    total = sum(w for _, w in shares)
    ranges: dict[str, tuple[float, float]] = {}
    at = 0.0
    for name, w in shares:
        ranges[name] = (at / total, (at + w) / total)
        at += w

    progress.step("separazione", *ranges["separazione"])
    separa.separate_song(folder, progress)
    progress.step("forme d'onda", *ranges["forme d'onda"])
    peaks.build_peaks(folder, progress)
    write_meta(folder, clear_analysis(folder, read_meta(folder)))
    log.info("rigenerato %s (stem e forme d'onda)", folder.name)

    done = {"beats": True, "chords": True, "lyrics": True}
    if do_analysis:
        done.update(analyze(folder, paths, progress, *ranges["analisi"], method=method))
    if do_lyrics:
        progress.step("testo", *ranges["testo"])
        try:
            lyrics.find_lyrics(folder, paths.whisper, progress)
        except Cancelled:
            raise
        except Exception:
            log.exception("testo non trovato per %s", folder.name)
            done["lyrics"] = False
    progress.update(1.0)
    return done
