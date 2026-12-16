from isola_aux.pipeline.chord_names import (
    chord_label,
    key_label,
    parse_harte,
    parse_lab,
    parse_sheet,
    parse_symbol,
)


def label(token, flats=False):
    c = parse_symbol(token)
    return None if c is None else chord_label(c[0], c[1], flats, c[2])


def test_symbols_from_song_sheets():
    cases = {
        "Am7": "Am7", "F#m": "F#m", "Bb/D": "A#/D", "CM7": "Cmaj7", "Cmaj7": "Cmaj7",
        "Em7b5": "Em7b5", "Bdim": "Bdim", "Gsus": "Gsus4", "D7sus4": "D7sus4",
        "Dadd9": "Dadd9", "A9": "A9", "E5": "E5", "C+": "Caug", "Am(maj7)": "Am(maj7)",
        "D/F#": "D/F#", "N.C.": "N",
        # Italian names
        "Do": "C", "Sol7": "G7", "LAm": "Am", "Fa#-": "F#m", "Mim": "Em", "Sib": "A#",
        "Re/Fa#": "D/F#",
    }  # fmt: skip
    for token, expected in cases.items():
        assert label(token) == expected, token
    assert label("Bb/D", flats=True) == "Bb/D"
    for word in ("a", "la", "mi", "Faded", "Amore", "Cosa", "the", "Hello", ""):
        assert parse_symbol(word) is None, word


def test_sheet_keeps_chord_lines_and_skips_lyrics():
    text = """Intro: Am  G  C  F (x2)
Am         G
La mia vita è qui
C            F
Mi ricordo il mare, Do re mi
[Dm]Some [G7]words in [Cmaj7]ChordPro
| Em | Am7 | D9 | G |"""
    labels = [chord_label(r, q, False, b) for r, q, b in parse_sheet(text)]
    assert labels == [
        "Am", "G", "C", "F", "Am", "G", "C", "F",
        "Dm", "G7", "Cmaj7", "Em", "Am7", "D9", "G",
    ]  # fmt: skip


def test_harte_and_lab():
    assert parse_harte("C:maj/3") == (0, "maj", 4)
    assert parse_harte("Bb:sus4(b7)") == (10, "7sus4", None)
    assert parse_harte("C#:min7") == (1, "min7", None)
    assert parse_harte("A:min/b7") == (9, "min", 7)
    assert parse_harte("G:7(#9)") == (7, "7", None)
    assert parse_harte("E") == (4, "maj", None)
    assert parse_harte("N") == parse_harte("X") == (None, None, None)
    rows = parse_lab("0.0 1.5 C:maj\n1.5\t3.0\tN\n\n3.0 2.0 G:maj\n")
    assert rows == [(0.0, 1.5, 0, "maj", None), (1.5, 3.0, None, None, None)]


def test_key_names():
    assert key_label(3, "minor") == "Ebm"
    assert key_label(6, "major") == "F#"
