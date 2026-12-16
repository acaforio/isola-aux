// Chords and key from the backend analysis (analysis.json: lv-chordia, librosa, a pasted
// song sheet, a .lab file or manual corrections), transposed with the pitch shift.
// Pure functions (tested in chords.test.ts). Times are seconds of the song.
import type { BeatGrid } from "./metronome";

/** Chord types (same names as the backend, pipeline/chord_names.py). */
export type Quality =
  | "maj" | "min" | "7" | "maj7" | "min7" | "6" | "min6" | "minmaj7" | "dim" | "dim7"
  | "hdim7" | "aug" | "sus2" | "sus4" | "7sus4" | "add9" | "madd9" | "9" | "maj9"
  | "min9" | "11" | "13" | "5"; // prettier-ignore

export interface Chord {
  /** Pitch class of the root (0 = C), null = no chord. */
  root: number | null;
  quality: Quality | null;
  /** Bass note when it is not the root (C/E), else null. */
  bass?: number | null;
}

export interface ChordSegment extends Chord {
  start: number;
  end: number;
  label: string;
}

export type ChordMethod = "lv-chordia" | "librosa" | "testo" | "lab";

export interface ChordAnalysis {
  segments: ChordSegment[];
  method?: ChordMethod;
  algorithm: number;
  source?: string;
  /** Corrected by hand; the automatic chords are in `auto`. */
  edited?: boolean;
  auto?: { segments: ChordSegment[]; method?: ChordMethod };
  /** Pasted sheet: semitones it was moved to fit the audio (guitar tuned down, capo). */
  sheet_shift?: number;
}

export interface KeyInfo {
  tonic: number;
  mode: "major" | "minor";
  label: string;
  confidence: number;
  /** The song's measured A4 (Hz). */
  a4_hz: number;
  tuning_cents: number;
}

/** Suffix after the root, simple family (for "simplified chords"), Italian description. */
export const QUALITIES: Record<Quality, { suffix: string; triad: Quality; label: string }> = {
  maj: { suffix: "", triad: "maj", label: "maggiore" },
  min: { suffix: "m", triad: "min", label: "minore" },
  "7": { suffix: "7", triad: "maj", label: "settima" },
  maj7: { suffix: "maj7", triad: "maj", label: "settima maggiore" },
  min7: { suffix: "m7", triad: "min", label: "minore settima" },
  "6": { suffix: "6", triad: "maj", label: "sesta" },
  min6: { suffix: "m6", triad: "min", label: "minore sesta" },
  minmaj7: { suffix: "m(maj7)", triad: "min", label: "minore settima maggiore" },
  dim: { suffix: "dim", triad: "dim", label: "diminuito" },
  dim7: { suffix: "dim7", triad: "dim", label: "settima diminuita" },
  hdim7: { suffix: "m7b5", triad: "dim", label: "semidiminuito" },
  aug: { suffix: "aug", triad: "aug", label: "aumentato" },
  sus2: { suffix: "sus2", triad: "maj", label: "sospeso 2" },
  sus4: { suffix: "sus4", triad: "maj", label: "sospeso 4" },
  "7sus4": { suffix: "7sus4", triad: "maj", label: "settima sospeso 4" },
  add9: { suffix: "add9", triad: "maj", label: "con nona" },
  madd9: { suffix: "madd9", triad: "min", label: "minore con nona" },
  "9": { suffix: "9", triad: "maj", label: "nona" },
  maj9: { suffix: "maj9", triad: "maj", label: "nona maggiore" },
  min9: { suffix: "m9", triad: "min", label: "minore nona" },
  "11": { suffix: "11", triad: "maj", label: "undicesima" },
  "13": { suffix: "13", triad: "maj", label: "tredicesima" },
  "5": { suffix: "5", triad: "maj", label: "bicordo (power chord)" },
};

/** Order of the chord types in the editor: the common ones first. */
export const EDITOR_QUALITIES: Quality[] = [
  "maj", "min", "7", "min7", "maj7", "sus4", "sus2", "7sus4", "add9", "6", "min6", "9",
  "dim", "dim7", "hdim7", "aug", "5", "maj9", "min9", "madd9", "minmaj7", "11", "13",
]; // prettier-ignore

const SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
// keys written with flats (same table as the backend, pipeline/chord_names.py)
const FLAT_MAJOR = new Set([0, 1, 3, 5, 8, 10]);
const FLAT_MINOR = new Set([0, 2, 3, 5, 7, 9, 10]);
/** Shown for "no chord". */
export const NO_CHORD = "N.C.";

export const pc = (n: number) => ((n % 12) + 12) % 12;

export function usesFlats(tonic: number, mode: KeyInfo["mode"]): boolean {
  return (mode === "minor" ? FLAT_MINOR : FLAT_MAJOR).has(pc(tonic));
}

/** Note names for the editor, spelled like the (shifted) key. */
export function noteNames(key: Pick<KeyInfo, "tonic" | "mode"> | null, semitones = 0): string[] {
  return key && !usesFlats(key.tonic + semitones, key.mode) ? SHARP : FLAT;
}

/** Key name after shifting by `semitones` (Ebm + 1 -> Em). */
export function keyName(key: Pick<KeyInfo, "tonic" | "mode">, semitones = 0): string {
  const t = pc(key.tonic + semitones);
  const names = usesFlats(t, key.mode) ? FLAT : SHARP;
  return names[t]! + (key.mode === "minor" ? "m" : "");
}

const NATURAL: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const LETTERS = "CDEFGAB";
// semitones above the root -> letters above the root (b2 2 b3 3 4 b5 5 b6 6 b7 7)
const STEPS = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];

/** Note `semitones` above a root, spelled from the root (third of D = F#, of Eb = G). */
export function intervalName(rootName: string, semitones: number): string | null {
  const s = pc(semitones);
  const letter = LETTERS[(LETTERS.indexOf(rootName[0]!) + STEPS[s]!) % 7]!;
  const acc0 = rootName.slice(1) === "#" ? 1 : rootName.slice(1) === "b" ? -1 : 0;
  const target = pc(NATURAL[rootName[0]!]! + acc0 + s);
  const acc = pc(target - NATURAL[letter]! + 6) - 6;
  if (Math.abs(acc) > 1) return null;
  return letter + (acc === 1 ? "#" : acc === -1 ? "b" : "");
}

/** The simple family of a chord: Am7 -> Am, G7 -> G, D/F# -> D. */
export function simplify<T extends Chord>(c: T): T {
  if (c.root === null) return c;
  return { ...c, quality: QUALITIES[c.quality ?? "maj"]?.triad ?? "maj", bass: null };
}

export function sameChord(a: Chord, b: Chord): boolean {
  return a.root === b.root && a.quality === b.quality && (a.bass ?? null) === (b.bass ?? null);
}

/** Simplified chords (Am7 -> Am), neighbours that became equal joined into one. */
export function simplifyAll(segs: ChordSegment[]): ChordSegment[] {
  const out: ChordSegment[] = [];
  for (const s of segs) {
    const c = simplify(s);
    const last = out[out.length - 1];
    if (last && sameChord(last, c) && Math.abs(last.end - c.start) < 1e-3) last.end = c.end;
    else out.push({ ...c });
  }
  return out;
}

/** The chord as heard after shifting by `semitones` (for the guitar diagrams). */
export function transpose(c: Chord, semitones: number): Chord {
  if (c.root === null) return c;
  return {
    root: pc(c.root + semitones),
    quality: c.quality,
    bass: c.bass === null || c.bass === undefined ? null : pc(c.bass + semitones),
  };
}

/** Chord name after shifting, spelled like the (shifted) key; "N.C." for no chord. */
export function chordName(
  c: Chord,
  key: Pick<KeyInfo, "tonic" | "mode"> | null,
  semitones = 0,
  simplified = false,
): string {
  if (c.root === null) return NO_CHORD;
  const ch = simplified ? simplify(c) : c;
  const flats = key ? usesFlats(key.tonic + semitones, key.mode) : true;
  const root = (flats ? FLAT : SHARP)[pc(ch.root! + semitones)]!;
  let name = root + (QUALITIES[ch.quality ?? "maj"]?.suffix ?? "");
  if (ch.bass !== null && ch.bass !== undefined && pc(ch.bass) !== pc(ch.root!)) {
    name +=
      "/" +
      (intervalName(root, ch.bass - ch.root!) ?? (flats ? FLAT : SHARP)[pc(ch.bass + semitones)]);
  }
  return name;
}

/**
 * Puts `chord` on [a, b): what was there is cut, the neighbours are trimmed, equal
 * neighbours are merged. Used by the manual editor (whole bar or half bar).
 */
export function replaceRange(
  segs: ChordSegment[],
  a: number,
  b: number,
  chord: Chord,
): ChordSegment[] {
  if (!(b > a)) return segs;
  const out: ChordSegment[] = [];
  const put = (s: ChordSegment) => {
    if (s.end - s.start <= 1e-6) return;
    const last = out[out.length - 1];
    if (last && sameChord(last, s) && Math.abs(last.end - s.start) < 1e-3) last.end = s.end;
    else out.push({ ...s });
  };
  let placed = false;
  for (const s of segs) {
    if (s.end <= a || s.start >= b) {
      if (!placed && s.start >= b) {
        put({ ...chord, bass: chord.bass ?? null, start: a, end: b, label: "" });
        placed = true;
      }
      put(s);
      continue;
    }
    if (s.start < a) put({ ...s, end: a });
    if (!placed) {
      put({ ...chord, bass: chord.bass ?? null, start: a, end: b, label: "" });
      placed = true;
    }
    if (s.end > b) put({ ...s, start: b });
  }
  if (!placed) put({ ...chord, bass: chord.bass ?? null, start: a, end: b, label: "" });
  return out;
}

/** Index of the segment playing at t (-1 before the first one). */
export function chordIndexAt(segs: ChordSegment[], t: number): number {
  let lo = 0;
  let hi = segs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (segs[mid]!.start <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** The next `n` segments with a chord after segment `i`. */
export function upcoming(segs: ChordSegment[], i: number, n: number): ChordSegment[] {
  const out: ChordSegment[] = [];
  for (let k = i + 1; k < segs.length && out.length < n; k++) {
    if (segs[k]!.root !== null) out.push(segs[k]!);
  }
  return out;
}

export interface BarTile {
  /** Bar number (0 = pickup before the first full bar). */
  bar: number;
  start: number;
  end: number;
  /** Chords heard in the bar, in order: the one playing at its start + the changes inside. */
  chords: ChordSegment[];
}

/** A change shorter than this share of a bar is not shown in the strip (a passing chord). */
const MIN_SHARE = 0.2;

/** One tile per bar with its chords; without beats, one tile per chord. */
export function barTiles(grid: BeatGrid | null, segs: ChordSegment[], duration: number): BarTile[] {
  if (!segs.length) return [];
  const bounds: Array<{ bar: number; time: number }> = [];
  if (grid) {
    for (let i = 0; i < grid.times.length; i++) {
      if (grid.beatInBar[i] === 0 && grid.bar[i]! >= 1)
        bounds.push({ bar: grid.bar[i]!, time: grid.times[i]! });
    }
  }
  if (!bounds.length) {
    return segs.map((s, k) => ({ bar: k + 1, start: s.start, end: s.end, chords: [s] }));
  }
  // a pickup before the first bar gets its own tile when it is long enough to matter
  if (bounds[0]!.time > 0.5) bounds.unshift({ bar: 0, time: 0 });
  else bounds[0] = { ...bounds[0]!, time: 0 };

  const tiles: BarTile[] = [];
  for (let b = 0; b < bounds.length; b++) {
    const start = bounds[b]!.time;
    const end = b + 1 < bounds.length ? bounds[b + 1]!.time : Math.max(duration, start);
    const len = Math.max(end - start, 1e-6);
    const chords: ChordSegment[] = [];
    let k = Math.max(0, chordIndexAt(segs, start + 1e-6));
    for (; k < segs.length && segs[k]!.start < end - 1e-6; k++) {
      const s = segs[k]!;
      const heard = Math.min(s.end, end) - Math.max(s.start, start);
      if (heard / len < MIN_SHARE) continue;
      const last = chords[chords.length - 1];
      if (last && sameChord(last, s)) continue;
      chords.push(s);
    }
    if (!chords.length) chords.push(segs[Math.max(0, chordIndexAt(segs, start + 1e-6))]!);
    tiles.push({ bar: bounds[b]!.bar, start, end, chords });
  }
  return tiles;
}

/** Index of the tile playing at t. */
export function tileIndexAt(tiles: BarTile[], t: number): number {
  let lo = 0;
  let hi = tiles.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tiles[mid]!.start <= t) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, lo - 1);
}
