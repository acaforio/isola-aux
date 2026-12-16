// Guitar chord shapes from chords-db (MIT, @tombatossals/chords-db), bundled with the app
// and loaded on first use (it works offline). Pure lookups, tested in guitar.test.ts.
import { pc, simplify, type Chord, type Quality } from "./chords";

/** One way to play a chord. Strings from low E (index 0) to high E. */
export interface Voicing {
  /** Fret per string relative to baseFret (1 = first fret drawn), 0 = open, -1 = muted. */
  frets: number[];
  /** Finger per string (1 index ... 4 little), 0 = none. */
  fingers: number[];
  /** Relative frets played as a barre. */
  barres: number[];
  /** Fret number of the first fret drawn. */
  baseFret: number;
}

interface DbChord {
  key: string;
  suffix: string;
  positions: Voicing[];
}
export interface GuitarDb {
  chords: Record<string, DbChord[]>;
}

// chords-db key names (# is written "sharp" in the object keys)
const DB_KEYS = ["C", "Csharp", "D", "Eb", "E", "F", "Fsharp", "G", "Ab", "A", "Bb", "B"];
// bass note names used in its slash suffixes ("/F#", "m/Bb")
const DB_BASS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "Bb", "B"];
const SUFFIX: Record<Quality, string | null> = {
  maj: "major",
  min: "minor",
  "7": "7",
  maj7: "maj7",
  min7: "m7",
  "6": "6",
  min6: "m6",
  minmaj7: "mmaj7",
  dim: "dim",
  dim7: "dim7",
  hdim7: "m7b5",
  aug: "aug",
  sus2: "sus2",
  sus4: "sus4",
  "7sus4": "7sus4",
  add9: "add9",
  madd9: "madd9",
  "9": "9",
  maj9: "maj9",
  min9: "m9",
  "11": "11",
  "13": "13",
  "5": null, // power chords are built below
};

let loading: Promise<GuitarDb> | null = null;

/** The chord database (a separate chunk, loaded once). */
export function loadGuitarDb(): Promise<GuitarDb> {
  loading ??= import("@tombatossals/chords-db/lib/guitar.json").then(
    (m) => (m as unknown as { default: GuitarDb }).default,
  );
  return loading;
}

/** Power chord (root + fifth + octave) with the root on the low E or the A string. */
function powerChord(root: number): Voicing[] {
  const onE = pc(root - 4); // fret of the root on the low E string
  const onA = pc(root - 9);
  const shape = (string: number, fret: number): Voicing => {
    const base = Math.max(1, fret);
    const rel = fret === 0 ? 0 : 1;
    const frets = [-1, -1, -1, -1, -1, -1];
    const fingers = [0, 0, 0, 0, 0, 0];
    frets[string] = rel;
    frets[string + 1] = rel + 2;
    frets[string + 2] = rel + 2;
    fingers[string] = fret === 0 ? 0 : 1;
    fingers[string + 1] = 3;
    fingers[string + 2] = 4;
    return { frets, fingers, barres: [], baseFret: fret === 0 ? 1 : base };
  };
  return [shape(0, onE), shape(1, onA)].sort((a, b) => a.baseFret - b.baseFret);
}

/**
 * Shapes for a chord (already transposed): the exact chord, else its slash-less form,
 * else its simple family (Am9 -> Am) so that something playable is always shown.
 * `exact` tells whether the shapes are of the chord itself.
 */
export function voicings(db: GuitarDb, c: Chord): { shapes: Voicing[]; exact: boolean } {
  if (c.root === null) return { shapes: [], exact: true };
  const root = pc(c.root);
  const quality = c.quality ?? "maj";
  if (quality === "5") return { shapes: powerChord(root), exact: true };
  const list = db.chords[DB_KEYS[root]!] ?? [];
  const find = (suffix: string | null) =>
    suffix ? list.find((x) => x.suffix === suffix)?.positions : undefined;
  if (c.bass !== null && c.bass !== undefined && pc(c.bass) !== root) {
    const prefix = quality === "min" ? "m" : quality === "maj" ? "" : null;
    const slash = prefix === null ? undefined : find(`${prefix}/${DB_BASS[pc(c.bass)]}`);
    if (slash?.length) return { shapes: slash, exact: true };
  }
  const own = find(SUFFIX[quality]);
  if (own?.length) return { shapes: own, exact: c.bass === null || c.bass === undefined };
  const simple = find(SUFFIX[simplify(c).quality ?? "maj"]);
  return { shapes: simple ?? [], exact: false };
}

/** Highest relative fret used, to size the diagram (at least 4 frets drawn). */
export function fretSpan(v: Voicing): number {
  return Math.max(4, ...v.frets);
}
