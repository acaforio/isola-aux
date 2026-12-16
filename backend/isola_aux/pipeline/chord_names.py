"""Chord vocabulary shared by the chord steps: qualities, names, parsing.

A chord is ``(root, quality, bass)``: pitch classes (0 = C) and a quality name from
``QUALITIES``; ``root None`` = no chord ("N"), ``bass None`` = the root is in the bass.

Three spellings are read:
- Harte labels, used by models and research datasets (``C:maj7/3``, ``Bb:min``, ``N``);
- chord symbols as written on song sheets and websites (``Am7``, ``F#m``, ``Bb/D``,
  ``Sol7``, ``LAm``, ``Fa#-``), including ChordPro (``[Am]``);
- and our own labels, written back with flats or sharps according to the key.
"""

from __future__ import annotations

import re
from typing import Any, NamedTuple

SHARP = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
FLAT = ("C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B")
# keys written with flats (tonic pitch class), the others with sharps
FLAT_MAJOR = {0, 1, 3, 5, 8, 10}
FLAT_MINOR = {0, 2, 3, 5, 7, 9, 10}


class Quality(NamedTuple):
    intervals: tuple[int, ...]  # semitones from the root, root first
    suffix: str  # as written after the root (C + "m7")
    triad: str  # simple family for "simplified chords" and key finding: maj/min/dim/aug


QUALITIES: dict[str, Quality] = {
    "maj": Quality((0, 4, 7), "", "maj"),
    "min": Quality((0, 3, 7), "m", "min"),
    "7": Quality((0, 4, 7, 10), "7", "maj"),
    "maj7": Quality((0, 4, 7, 11), "maj7", "maj"),
    "min7": Quality((0, 3, 7, 10), "m7", "min"),
    "6": Quality((0, 4, 7, 9), "6", "maj"),
    "min6": Quality((0, 3, 7, 9), "m6", "min"),
    "minmaj7": Quality((0, 3, 7, 11), "m(maj7)", "min"),
    "dim": Quality((0, 3, 6), "dim", "dim"),
    "dim7": Quality((0, 3, 6, 9), "dim7", "dim"),
    "hdim7": Quality((0, 3, 6, 10), "m7b5", "dim"),
    "aug": Quality((0, 4, 8), "aug", "aug"),
    "sus2": Quality((0, 2, 7), "sus2", "maj"),
    "sus4": Quality((0, 5, 7), "sus4", "maj"),
    "7sus4": Quality((0, 5, 7, 10), "7sus4", "maj"),
    "add9": Quality((0, 4, 7, 2), "add9", "maj"),
    "madd9": Quality((0, 3, 7, 2), "madd9", "min"),
    "9": Quality((0, 4, 7, 10, 2), "9", "maj"),
    "maj9": Quality((0, 4, 7, 11, 2), "maj9", "maj"),
    "min9": Quality((0, 3, 7, 10, 2), "m9", "min"),
    "11": Quality((0, 7, 10, 2, 5), "11", "maj"),
    "13": Quality((0, 4, 7, 10, 2, 9), "13", "maj"),
    "5": Quality((0, 7), "5", "maj"),
}

# Harte shorthands (models, .lab files) -> our quality names
_HARTE = {
    "maj": "maj",
    "min": "min",
    "7": "7",
    "maj7": "maj7",
    "min7": "min7",
    "maj6": "6",
    "6": "6",
    "min6": "min6",
    "minmaj7": "minmaj7",
    "dim": "dim",
    "dim7": "dim7",
    "hdim7": "hdim7",
    "aug": "aug",
    "sus2": "sus2",
    "sus4": "sus4",
    "sus4(b7)": "7sus4",
    "maj(9)": "add9",
    "maj(2)": "add9",
    "min(9)": "madd9",
    "9": "9",
    "maj9": "maj9",
    "min9": "min9",
    "11": "11",
    "13": "13",
    "5": "5",
}

# scale degrees (Harte bass and extensions) -> semitones
_DEGREES = {
    "1": 0, "b2": 1, "2": 2, "#2": 3, "b3": 3, "3": 4, "4": 5, "#4": 6, "b5": 6, "5": 7,
    "#5": 8, "b6": 8, "6": 9, "bb7": 9, "b7": 10, "7": 11, "b9": 1, "9": 2, "#9": 3,
    "11": 5, "#11": 6, "b13": 8, "13": 9,
}  # fmt: skip

_LETTERS = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
_SOLFEGE = {"do": 0, "re": 2, "mi": 4, "fa": 5, "sol": 7, "la": 9, "si": 11}


def uses_flats(tonic: int, mode: str) -> bool:
    return tonic % 12 in (FLAT_MINOR if mode == "minor" else FLAT_MAJOR)


def note_name(pc: int, flats: bool) -> str:
    return (FLAT if flats else SHARP)[pc % 12]


def chord_label(root: int | None, quality: str | None, flats: bool, bass: int | None = None) -> str:
    """ "Am7", "Bb/D", "N" (no chord)."""
    if root is None:
        return "N"
    q = QUALITIES.get(quality or "maj", QUALITIES["maj"])
    name = note_name(root, flats)
    label = name + q.suffix
    if bass is not None and bass % 12 != root % 12:
        label += "/" + (interval_name(name, bass - root) or note_name(bass, flats))
    return label


_NATURAL = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
_LETTER_ORDER = "CDEFGAB"
# semitones above the root -> letters above the root (b2 2 b3 3 4 b5 5 b6 6 b7 7)
_STEPS = (0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6)


def interval_name(root_name: str, semitones: int) -> str | None:
    """Note at ``semitones`` above a root, spelled from the root: the third of D is F#,
    the third of Eb is G, the fifth of B is F#. None when a double sharp/flat is needed."""
    semitones %= 12
    letter = _LETTER_ORDER[(_LETTER_ORDER.index(root_name[0]) + _STEPS[semitones]) % 7]
    target = (_NATURAL[root_name[0]] + _accidentals(root_name[1:]) + semitones) % 12
    acc = (target - _NATURAL[letter] + 6) % 12 - 6
    if abs(acc) > 1:
        return None
    return letter + ("#" if acc == 1 else "b" if acc == -1 else "")


def key_label(tonic: int, mode: str) -> str:
    return note_name(tonic, uses_flats(tonic, mode)) + ("m" if mode == "minor" else "")


def chord_dict(
    start: float, end: float, root: int | None, quality: str | None, bass: int | None, flats: bool
) -> dict[str, Any]:
    return {
        "start": round(float(start), 3),
        "end": round(float(end), 3),
        "root": root,
        "quality": quality if root is not None else None,
        "bass": bass if root is not None and bass is not None and bass != root else None,
        "label": chord_label(root, quality, flats, bass),
    }


def _accidentals(s: str) -> int:
    return s.count("#") + s.count("♯") - s.count("b") - s.count("♭")


# ---------------------------------------------------------------- Harte


def parse_harte(label: str) -> tuple[int | None, str | None, int | None]:
    """``C:maj7/3`` -> (0, "maj7", 4); ``N``/``X`` -> (None, None, None)."""
    label = label.strip()
    m = re.fullmatch(r"([A-G])([#b]*)(?::([^/]*))?(?:/(.+))?", label)
    if not m:
        return None, None, None
    root = (_LETTERS[m.group(1)] + _accidentals(m.group(2))) % 12
    shorthand = m.group(3) if m.group(3) is not None else "maj"
    quality = _HARTE.get(shorthand)
    if quality is None:
        base = shorthand.split("(")[0]
        quality = _HARTE.get(base) or _family(shorthand)
    bass = None
    if m.group(4):
        semis = _DEGREES.get(m.group(4))
        if semis is not None and semis != 0:
            bass = (root + semis) % 12
    return root, quality, bass


def _family(text: str) -> str:
    """Best simple quality for a shorthand we do not know."""
    t = text.lower()
    for key in ("hdim", "dim", "aug", "sus2", "sus4", "min", "maj"):
        if key in t:
            return {"hdim": "hdim7"}.get(key, key)
    if t.startswith("1"):  # "C:1/1": a single note, shown as a power chord
        return "5"
    return "maj"


# ---------------------------------------------------------------- chord sheets

# suffixes found on song sheets -> our quality names (compared case-sensitively first,
# then lower-cased, because "M7" is major seventh but "m7" is minor seventh)
_SHEET = {
    "": "maj", "M": "maj", "maj": "maj", "major": "maj",
    "m": "min", "min": "min", "-": "min", "mi": "min",
    "7": "7", "dom7": "7",
    "maj7": "maj7", "M7": "maj7", "Maj7": "maj7", "7M": "maj7", "j7": "maj7",
    "Δ": "maj7", "Δ7": "maj7", "7+": "maj7",
    "m7": "min7", "min7": "min7", "-7": "min7", "mi7": "min7",
    "6": "6", "m6": "min6", "-6": "min6", "min6": "min6",
    "mmaj7": "minmaj7", "m(maj7)": "minmaj7", "mM7": "minmaj7", "m7+": "minmaj7",
    "dim": "dim", "°": "dim", "o": "dim", "dim5": "dim",
    "dim7": "dim7", "°7": "dim7", "o7": "dim7",
    "m7b5": "hdim7", "m7(b5)": "hdim7", "ø": "hdim7", "ø7": "hdim7", "-7b5": "hdim7",
    "aug": "aug", "+": "aug", "#5": "aug", "+5": "aug", "5+": "aug",
    "sus2": "sus2", "2": "add9",
    "sus4": "sus4", "sus": "sus4", "4": "sus4",
    "7sus4": "7sus4", "7sus": "7sus4", "7sus2": "7sus4", "7(sus4)": "7sus4",
    "add9": "add9", "add2": "add9", "(add9)": "add9", "(9)": "add9",
    "madd9": "madd9", "m(add9)": "madd9", "madd2": "madd9", "m(9)": "madd9",
    "9": "9", "maj9": "maj9", "M9": "maj9", "m9": "min9", "min9": "min9", "-9": "min9",
    "11": "11", "m11": "min7", "13": "13", "maj13": "maj7", "m13": "min7",
    "5": "5", "(5)": "5",
}  # fmt: skip

_ROOT_RE = re.compile(
    # solfège first: "Do" is C, not D diminished
    r"^(?:(?P<solf>do|re|mi|fa|sol|la|si)|(?P<letter>[A-G]))(?P<acc>[#b♯♭]?)",
    re.IGNORECASE,
)


def parse_symbol(token: str) -> tuple[int | None, str | None, int | None] | None:
    """A chord symbol from a song sheet, or None when the token is not a chord.

    English roots must be capital letters (``a`` is a word); Italian roots must be
    capitalised (``Sol``, ``SOL``): ``la`` and ``mi`` are words too.
    """
    tok = token.strip().strip(",.;")
    if tok.upper() in ("N.C.", "NC", "N.C", "N"):
        return None, None, None
    main, _, bass_txt = tok.partition("/")
    m = _ROOT_RE.match(main)
    if not m:
        return None
    if m.group("letter"):
        if not m.group("letter").isupper():
            return None
        root = _LETTERS[m.group("letter")]
    else:
        solf = m.group("solf")
        if not solf[0].isupper():
            return None
        root = _SOLFEGE[solf.lower()]
    root = (root + _accidentals(m.group("acc"))) % 12
    suffix = main[m.end() :]
    quality = _sheet_quality(suffix)
    if quality is None:
        return None
    bass = None
    if bass_txt:
        b = _ROOT_RE.fullmatch(bass_txt) or _ROOT_RE.match(bass_txt)
        if not b or b.end() != len(bass_txt):
            return None
        letter = b.group("letter")
        bass_pc = _LETTERS[letter.upper()] if letter else _SOLFEGE[b.group("solf").lower()]
        bass = (bass_pc + _accidentals(b.group("acc"))) % 12
        if bass == root:
            bass = None
    return root, quality, bass


def _sheet_quality(suffix: str) -> str | None:
    if suffix in _SHEET:
        return _SHEET[suffix]
    # Italian sheets often write the minor in lower case after a capitalised root
    # ("LAm", "Mim") or with "min"; drop decorations like "(b9)" we do not show
    base = re.sub(r"\(.*?\)$", "", suffix)
    if base in _SHEET:
        return _SHEET[base]
    if base.lower() in _SHEET and not base.startswith("M"):
        return _SHEET[base.lower()]
    if re.fullmatch(r"[mM]?(aj|in)?[0-9#b+()-]{1,6}", base):
        return "min7" if base.startswith(("m", "min")) and not base.startswith("maj") else "7"
    return None


_IGNORED = re.compile(r"^(\||\|\||/|-|–|x\d+|\(x\d+\)|\d+x|\(\d+x\)|%|:|\.\.\.)$", re.IGNORECASE)


def parse_sheet(text: str) -> list[tuple[int | None, str | None, int | None]]:
    """Chords of a song sheet in reading order.

    ChordPro brackets (``[Am]``) are always chords. Other lines count as chord lines
    when most of their words are chords, so lyrics lines are skipped even when they
    contain words like "La" or "Mi".
    """
    out: list[tuple[int | None, str | None, int | None]] = []
    for line in text.splitlines():
        brackets = re.findall(r"\[([^\]]+)\]", line)
        if brackets:
            for b in brackets:
                c = parse_symbol(b)
                if c is not None and c[0] is not None:
                    out.append(c)
            continue
        words = [w for w in re.split(r"\s+", line.strip()) if w]
        words = [w for w in words if not _IGNORED.match(w) and not w.endswith(":")]
        if not words:
            continue
        parsed = [parse_symbol(w) for w in words]
        chords = [c for c in parsed if c is not None and c[0] is not None]
        if len(chords) / len(words) >= 0.6:
            out.extend(chords)
    return out


# ---------------------------------------------------------------- .lab files


def parse_lab(text: str) -> list[tuple[float, float, int | None, str | None, int | None]]:
    """``start end label`` per line (Isophonics, Billboard, Chordino exports)."""
    out = []
    for line in text.splitlines():
        parts = line.split()
        if len(parts) < 3:
            continue
        try:
            start, end = float(parts[0]), float(parts[1])
        except ValueError:
            continue
        if end <= start:
            continue
        root, quality, bass = parse_harte(parts[2])
        out.append((start, end, root, quality, bass))
    return out
