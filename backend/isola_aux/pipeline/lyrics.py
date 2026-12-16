"""Lyrics synced to the song (Phase 6).

Where the text and its timing come from, in order:

1. **LRCLIB** (free, no account): lyrics with line times, searched by artist, title and
   duration. Used as they are when a synced version has the song's duration.
2. LRCLIB text with **timing from the voice**: when LRCLIB has only plain lyrics, or
   only synced lyrics of another version (studio vs live), faster-whisper transcribes the
   vocal stem with word times and the correct text is placed on the heard words.
3. **Transcription of the voice** (faster-whisper, offline) when nothing is found.

The user can also paste lyrics (plain text, aligned like 2, or LRC with times, used as
they are) and shift all lines earlier/later (``offset``).

Section ``lyrics`` of analysis.json::

    {"lines": [{"start": 60.25, "end": 69.4, "text": "We chase misprinted lies",
                "words": [{"start": 60.25, "end": 60.6, "text": "We"}, ...]}],  # optional
     "source": "lrclib" | "lrclib+voce" | "voce" | "testo" | "lrc",
     "offset": 0.0, "language": "en", "match": 0.82, "algorithm": 1,
     "lrclib_id": 3797357, "artist": "...", "title": "..."}
"""

from __future__ import annotations

import dataclasses
import difflib
import json
import logging
import os
import re
import threading
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

from .. import __version__, models
from ..analysis import read_analysis, write_sections
from ..paths import get_paths
from ..progress import Progress
from ..slim import install_placeholders
from ..song import read_meta

log = logging.getLogger(__name__)

ALGORITHM_VERSION = 1
LRCLIB_API = "https://lrclib.net/api"
# name, version and project page, as LRCLIB asks (no data about who is using the app)
USER_AGENT = f"IsolaAux/{__version__} (https://github.com/acaforio/isola-aux)"
# a synced text is used as it is only for a version this close in length
DURATION_TOLERANCE = 3.0
WHISPER_MODEL = "small"
WHISPER_SR = 16000
# a line from the transcription ends at a pause this long or after this many words
LINE_PAUSE = 0.8
LINE_WORDS = 10
MAX_OFFSET = 30.0

Fetch = Callable[[str, dict[str, Any]], Any]
Transcriber = Callable[[np.ndarray, str | None, Progress], tuple[list[dict[str, Any]], str]]

# ---------------------------------------------------------------- text helpers

_TIME = re.compile(r"\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]")
_OFFSET = re.compile(r"\[offset:\s*([+-]?\d+)\s*\]", re.IGNORECASE)
_WORD_TIME = re.compile(r"<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>")
_SECTION = re.compile(r"^\s*[\[(][^\])]*[\])]\s*$")  # "[Chorus]", "(Ritornello)"


def parse_lrc(text: str) -> list[tuple[float, str]]:
    """(time, text) per timed line of an LRC file, sorted; [offset:ms] applied."""
    m = _OFFSET.search(text)
    shift = -int(m.group(1)) / 1000.0 if m else 0.0  # LRC: positive offset = earlier
    out: list[tuple[float, str]] = []
    for raw in text.splitlines():
        stamps = list(_TIME.finditer(raw))
        if not stamps:
            continue
        words = _WORD_TIME.sub("", raw[stamps[-1].end() :]).strip()
        for s in stamps:
            frac = s.group(3) or "0"
            t = int(s.group(1)) * 60 + int(s.group(2)) + int(frac) / 10 ** len(frac)
            out.append((max(0.0, t + shift), words))
    return sorted(out, key=lambda x: x[0])


def is_lrc(text: str) -> bool:
    return len(parse_lrc(text)) >= 3


def lrc_lines(entries: Sequence[tuple[float, str]], duration: float) -> list[dict[str, Any]]:
    """Timed lines: each lasts until the next time (empty LRC lines end the previous)."""
    lines = []
    for i, (t, words) in enumerate(entries):
        if not words:
            continue
        nxt = entries[i + 1][0] if i + 1 < len(entries) else min(duration, t + 8.0)
        lines.append({"start": round(t, 3), "end": round(max(nxt, t + 0.2), 3), "text": words})
    return lines


def text_lines(text: str) -> list[str]:
    """Lines of plain lyrics: no empty lines, no section labels, no LRC times."""
    out = []
    for raw in text.splitlines():
        line = _WORD_TIME.sub("", _TIME.sub("", raw)).strip()
        if line and not _SECTION.match(line):
            out.append(line)
    return out


def norm(word: str) -> str:
    """Comparable form of a word: lower case, no accents, letters and digits only."""
    w = unicodedata.normalize("NFKD", word.lower())
    return "".join(c for c in w if c.isalnum())


def clean_query(artist: str, title: str) -> tuple[str, str]:
    """Artist and title for the search: no "(Official Video)", "[HD]", "feat. ...";
    "Artist - Title" split when the artist is unknown (titles of videos)."""
    title = re.sub(r"\s*[\[(][^\])]*[\])]", "", title or "")
    title = re.sub(r"\s+(feat\.?|ft\.?|featuring)\s.*$", "", title, flags=re.IGNORECASE)
    artist = (artist or "").strip()
    if not artist and " - " in title:
        artist, title = title.split(" - ", 1)
    return artist.strip(), title.strip(" -–\"'")


# ---------------------------------------------------------------- LRCLIB


def _fetch(path: str, params: dict[str, Any]) -> Any:
    """GET on the LRCLIB API; None when not found."""
    url = f"{LRCLIB_API}/{path}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=12) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def lrclib_candidates(
    artist: str, title: str, duration: float, fetch: Fetch = _fetch
) -> list[dict[str, Any]]:
    """Records for the song: the exact match first, then the search results."""
    found: list[dict[str, Any]] = []
    if artist:  # the exact lookup needs both names
        exact = fetch(
            "get", {"artist_name": artist, "track_name": title, "duration": round(duration)}
        )
        if isinstance(exact, dict) and exact.get("id"):
            found.append(exact)
    query = {"track_name": title, "artist_name": artist} if artist else {"q": title}
    results = fetch("search", query) or []
    if not results:
        results = fetch("search", {"q": f"{artist} {title}".strip()}) or []
    seen = {r["id"] for r in found}
    found += [r for r in results if isinstance(r, dict) and r.get("id") not in seen]
    return found


def _similar(a: str, b: str) -> float:
    return difflib.SequenceMatcher(None, norm(a), norm(b)).ratio()


def pick(
    records: Sequence[dict[str, Any]], artist: str, title: str, duration: float
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """(synced record of this version, record whose text is the song's), either None."""
    same = [
        r
        for r in records
        if _similar(r.get("trackName", ""), title) >= 0.75
        and (not artist or _similar(r.get("artistName", ""), artist) >= 0.6)
    ]
    timed = [
        r
        for r in same
        if r.get("syncedLyrics")
        and abs(float(r.get("duration") or 0) - duration) <= DURATION_TOLERANCE
    ]
    synced = _consensus(timed, duration)
    texts = [
        r for r in same if r.get("plainLyrics") or r.get("syncedLyrics") or r.get("instrumental")
    ]
    text = min(texts, key=lambda r: abs(float(r.get("duration") or 0) - duration), default=None)
    return synced, text


def _first_time(record: dict[str, Any]) -> float:
    return next((t for t, w in parse_lrc(record.get("syncedLyrics") or "") if w), -1.0)


def _consensus(timed: list[dict[str, Any]], duration: float) -> dict[str, Any] | None:
    """Among synced versions of the same length, the one the others agree with: user
    submissions are sometimes shifted (e.g. an intro cut). Groups start within 1 s;
    the biggest group wins, then the closest length."""
    if not timed:
        return None
    firsts = [_first_time(r) for r in timed]

    def agree(i: int) -> int:
        return sum(abs(firsts[i] - f) <= 1.0 for f in firsts)

    best = max(
        range(len(timed)),
        key=lambda i: (agree(i), -abs(float(timed[i]["duration"]) - duration)),
    )
    return timed[best]


def record_text(record: dict[str, Any]) -> str:
    if record.get("plainLyrics"):
        return str(record["plainLyrics"])
    return "\n".join(t for _s, t in parse_lrc(record.get("syncedLyrics") or ""))


# ---------------------------------------------------------------- voice (faster-whisper)

_model_lock = threading.Lock()
_model: Any = None


def _whisper(model_dir: Path, progress: Progress | None = None) -> Any:
    """The faster-whisper model; ``model_dir`` is the whisper cache (``Paths.whisper``)."""
    global _model
    with _model_lock:
        if _model is None:
            install_placeholders()
            from faster_whisper import WhisperModel  # heavy import, only when needed

            # first use: download with progress; then a local folder, never the network
            paths = dataclasses.replace(get_paths(), cache=model_dir.parent)
            local = models.ensure("testi", progress, paths)
            _model = WhisperModel(
                str(local),
                device="cpu",
                compute_type="int8",
                cpu_threads=os.cpu_count() or 4,
            )
        return _model


def whisper_id() -> str:
    try:
        install_placeholders()
        from faster_whisper import __version__ as ver
    except ImportError:  # pragma: no cover
        ver = "?"
    return f"faster-whisper-{WHISPER_MODEL}@{ver}"


def make_transcriber(model_dir: Path) -> Transcriber:
    """Transcription of a 16 kHz mono signal: segments with word times, and language."""

    def run(y: np.ndarray, language: str | None, progress: Progress):
        model = _whisper(model_dir, progress)
        progress.update(0.05)
        duration = max(y.size / WHISPER_SR, 1e-6)
        segments, info = model.transcribe(
            y,
            language=language,
            word_timestamps=True,
            vad_filter=True,
            # singing is not speech: a softer voice detector keeps sung lines
            vad_parameters={
                "threshold": 0.2,
                "min_silence_duration_ms": 1500,
                "speech_pad_ms": 600,
            },
            condition_on_previous_text=False,  # songs repeat: avoids loops of text
            beam_size=5,
        )
        out = []
        for seg in segments:
            words = []
            for w in seg.words or []:
                if not w.word.strip():
                    continue
                word = {"start": round(w.start, 3), "end": round(w.end, 3), "text": w.word.strip()}
                if words and not w.word.startswith(" "):
                    word["glue"] = True  # part of the previous word ("l" + "'avevo")
                words.append(word)
            if words:
                out.append({"start": words[0]["start"], "end": words[-1]["end"], "words": words})
            progress.update(0.05 + 0.95 * min(1.0, seg.end / duration))
        return out, info.language

    return run


def words_of(segments: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    return [w for s in segments for w in s["words"]]


def words_to_lines(segments: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Lines from the transcription: a new line at a pause, after a sentence mark once
    the line has a few words, or after LINE_WORDS words."""
    lines: list[dict[str, Any]] = []
    cur: list[dict[str, Any]] = []
    for w in words_of(segments):
        if cur and not w.get("glue"):
            pause = w["start"] - cur[-1]["end"] > LINE_PAUSE
            sentence = cur[-1]["text"][-1:] in ".,;:!?" and len(cur) >= 4
            if pause or sentence or len(cur) >= LINE_WORDS:
                lines.append(_line(cur))
                cur = []
        cur.append(w)
    if cur:
        lines.append(_line(cur))
    return lines


def join_words(words: Sequence[dict[str, Any]]) -> str:
    """Words as a line of text: no space inside a word split by the model ("l'avevo")."""
    return "".join(
        ("" if i == 0 or w.get("glue") else " ") + w["text"] for i, w in enumerate(words)
    )


def _line(words: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "start": words[0]["start"],
        "end": words[-1]["end"],
        "text": join_words(words),
        "words": words,
    }


def align_text(lines: Sequence[str], heard: Sequence[dict[str, Any]]) -> tuple[list[dict], float]:
    """The right text placed on the heard words: words matched in order (the text is
    correct, the times come from the voice). Unmatched lines are placed between their
    neighbours. Returns the timed lines and the share of text words found in the voice."""
    tokens: list[tuple[int, str, str]] = []  # (line, word as written, normalised)
    for i, line in enumerate(lines):
        for word in line.split():
            if norm(word):
                tokens.append((i, word, norm(word)))
    heard_n = [norm(w["text"]) for w in heard]
    sm = difflib.SequenceMatcher(None, [t[2] for t in tokens], heard_n, autojunk=False)
    timing: dict[int, dict[str, Any]] = {}
    for a, b, size in sm.get_matching_blocks():
        for k in range(size):
            timing[a + k] = heard[b + k]
    match = len(timing) / max(len(tokens), 1)

    out: list[dict[str, Any]] = []
    for i, text in enumerate(lines):
        idx = [k for k, t in enumerate(tokens) if t[0] == i]
        found = [timing[k] for k in idx if k in timing]
        line: dict[str, Any] = {"start": None, "end": None, "text": text}
        if found:
            line["start"], line["end"] = found[0]["start"], found[-1]["end"]
            line["words"] = _spread_words(
                [tokens[k][1] for k in idx], [timing.get(k) for k in idx], line
            )
        out.append(line)
    _place_unmatched(out)
    return out, round(match, 3)


def _spread_words(words: list[str], times: list[dict | None], line: dict) -> list[dict]:
    """Word times for the line: heard ones as they are, the others in between."""
    out = []
    for j, (w, t) in enumerate(zip(words, times, strict=True)):
        if t is not None:
            out.append({"start": t["start"], "end": t["end"], "text": w})
            continue
        prev = next((times[k] for k in range(j - 1, -1, -1) if times[k]), None)
        nxt = next((times[k] for k in range(j + 1, len(times)) if times[k]), None)
        a = prev["end"] if prev else line["start"]
        b = nxt["start"] if nxt else line["end"]
        if b <= a:
            b = a + 0.15
        out.append({"start": round(a, 3), "end": round(b, 3), "text": w})
    return out


def _place_unmatched(lines: list[dict[str, Any]]) -> None:
    """Lines with no heard word go evenly between the timed lines around them."""
    i = 0
    while i < len(lines):
        if lines[i]["start"] is not None:
            i += 1
            continue
        j = i
        while j < len(lines) and lines[j]["start"] is None:
            j += 1
        a = (
            lines[i - 1]["end"]
            if i > 0
            else max(0.0, (lines[j]["start"] if j < len(lines) else 0) - 3.0 * (j - i))
        )
        b = lines[j]["start"] if j < len(lines) else a + 3.0 * (j - i)
        step = max((b - a) / (j - i), 0.2)
        for k in range(i, j):
            lines[k]["start"] = round(a + step * (k - i), 3)
            lines[k]["end"] = round(a + step * (k - i + 1), 3)
            lines[k]["guess"] = True
        i = j


# whisper places sung lines up to a few seconds off: a line start moves to where the
# voice starts again after a pause, when one is this close
SNAP_REACH = 3.0


def vocal_onsets(y: np.ndarray, hop: float = 0.05, quiet_db: float = -30.0) -> np.ndarray:
    """Times (s) where the voice starts after at least 0.3 s of quiet (16 kHz signal)."""
    h = int(WHISPER_SR * hop)
    if y.size < h:
        return np.zeros(0)
    rms = np.sqrt(np.convolve(y.astype(np.float64) ** 2, np.ones(h) / h, "same")[::h])
    ref = np.percentile(rms, 95) or 1.0
    voiced = 20 * np.log10(np.maximum(rms, 1e-9) / ref) > quiet_db
    out, silent = [], int(0.3 / hop)  # the very start counts as after a pause
    for i, v in enumerate(voiced):
        if v and silent * hop >= 0.3:
            out.append(round(i * hop, 3))
        silent = 0 if v else silent + 1
    return np.asarray(out)


def snap_lines(lines: list[dict[str, Any]], onsets: np.ndarray) -> list[dict[str, Any]]:
    """Line starts moved to the nearest voice onset (in order); words follow the line."""
    prev = -1.0
    for line in lines:
        near = onsets[(onsets > prev + 0.5) & (np.abs(onsets - line["start"]) <= SNAP_REACH)]
        if near.size:
            new = float(near[np.argmin(np.abs(near - line["start"]))])
            delta = new - line["start"]
            line["start"] = round(new, 3)
            line["end"] = round(max(line["end"] + delta, new + 0.2), 3)
            for w in line.get("words", []):
                w["start"] = round(w["start"] + delta, 3)
                w["end"] = round(w["end"] + delta, 3)
        prev = line["start"]
    return lines


# ---------------------------------------------------------------- song level


def _vocals_16k(folder: Path) -> np.ndarray:
    """The vocal stem (or the mix) as 16 kHz mono, as faster-whisper wants."""
    import librosa  # already a dependency (Phase 5)

    path = folder / "stems" / "vocals.flac"
    if not path.is_file():
        path = folder / "original.flac"
    y, sr = sf.read(path, dtype="float32", always_2d=True)
    return librosa.resample(y.mean(axis=1), orig_sr=sr, target_sr=WHISPER_SR).astype(np.float32)


def _section(lines: list[dict[str, Any]], source: str, **extra: Any) -> dict[str, Any]:
    return {
        "lines": lines,
        "source": source,
        "offset": 0.0,
        "algorithm": ALGORITHM_VERSION,
        **{k: v for k, v in extra.items() if v is not None},
    }


def _store(folder: Path, section: dict[str, Any], model: str) -> dict[str, Any]:
    write_sections(folder, {"lyrics": (section, model)})
    log.info("testo di %s: %d righe (%s)", folder.name, len(section["lines"]), section["source"])
    return section


def find_lyrics(
    folder: Path,
    model_dir: Path,
    progress: Progress | None = None,
    artist: str | None = None,
    title: str | None = None,
    use_lrclib: bool = True,
    fetch: Fetch = _fetch,
    transcriber: Transcriber | None = None,
) -> dict[str, Any]:
    """Lyrics of a song: LRCLIB, else LRCLIB text with times from the voice, else the
    transcription of the voice. ``use_lrclib=False`` transcribes the voice directly."""
    progress = progress or Progress()
    meta = read_meta(folder)
    artist, title = clean_query(
        meta.get("artist", "") if artist is None else artist,
        meta.get("title", "") if title is None else title,
    )
    duration = float(meta.get("duration") or 0.0)
    ref: dict[str, Any] | None = None
    if use_lrclib and title:
        progress.update(0.02)
        try:
            records = lrclib_candidates(artist, title, duration, fetch)
        except (OSError, ValueError) as e:  # offline, timeout, bad answer
            log.warning("LRCLIB non raggiungibile: %s", e)
            records = []
        synced, ref = pick(records, artist, title, duration)
        if synced:
            lines = lrc_lines(parse_lrc(synced["syncedLyrics"]), duration)
            section = _section(lines, "lrclib", lrclib_id=synced["id"], artist=artist, title=title)
            progress.update(1.0)
            return _store(folder, section, "lrclib")
        if ref and ref.get("instrumental"):
            section = _section([], "lrclib", lrclib_id=ref["id"], instrumental=True)
            progress.update(1.0)
            return _store(folder, section, "lrclib")
    progress.update(0.05)
    y = _vocals_16k(folder)
    run = transcriber or make_transcriber(model_dir)
    sub = progress.child(0.05, 0.98)
    segments, language = run(y, None, sub)
    progress.check()
    if ref:
        lines, match = align_text(text_lines(record_text(ref)), words_of(segments))
        lines = snap_lines(lines, vocal_onsets(y))
        section = _section(
            lines,
            "lrclib+voce",
            lrclib_id=ref["id"],
            language=language,
            match=match,
            artist=artist,
            title=title,
        )
        model = f"lrclib+{whisper_id()}"
    else:
        if not segments:
            raise ValueError("nella traccia della voce non si sentono parole")
        lines = snap_lines(words_to_lines(segments), vocal_onsets(y))
        section = _section(lines, "voce", language=language)
        model = whisper_id()
    progress.update(1.0)
    return _store(folder, section, model)


def import_lyrics(
    folder: Path,
    model_dir: Path,
    text: str,
    progress: Progress | None = None,
    transcriber: Transcriber | None = None,
) -> dict[str, Any]:
    """Lyrics pasted by the user: LRC (with times) as it is, plain text on the voice."""
    progress = progress or Progress()
    duration = float(read_meta(folder).get("duration") or 0.0)
    if is_lrc(text):
        section = _section(lrc_lines(parse_lrc(text), duration), "lrc")
        progress.update(1.0)
        return _store(folder, section, "lrc")
    lines = text_lines(text)
    if not lines:
        raise ValueError("il testo è vuoto")
    run = transcriber or make_transcriber(model_dir)
    sub = progress.child(0.02, 0.98)
    y = _vocals_16k(folder)
    segments, language = run(y, None, sub)
    aligned, match = align_text(lines, words_of(segments))
    aligned = snap_lines(aligned, vocal_onsets(y))
    section = _section(aligned, "testo", language=language, match=match)
    progress.update(1.0)
    return _store(folder, section, f"testo+{whisper_id()}")


def set_offset(folder: Path, offset: float) -> dict[str, Any]:
    """All lines earlier (negative) or later (positive), in seconds."""
    data = read_analysis(folder) or {}
    section = data.get("lyrics")
    if not section:
        raise ValueError("il brano non ha ancora un testo")
    if not np.isfinite(offset):
        raise ValueError("spostamento non valido")
    section = {**section, "offset": round(float(np.clip(offset, -MAX_OFFSET, MAX_OFFSET)), 3)}
    write_sections(folder, {"lyrics": (section, data["models"].get("lyrics", ""))})
    return section
