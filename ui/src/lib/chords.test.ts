import { describe, expect, it } from "vitest";
import {
  NO_CHORD,
  barTiles,
  chordIndexAt,
  chordName,
  intervalName,
  keyName,
  noteNames,
  replaceRange,
  sameChord,
  simplifyAll,
  tileIndexAt,
  transpose,
  upcoming,
  type ChordSegment,
} from "./chords";
import { beatGrid } from "./metronome";

const seg = (
  start: number,
  end: number,
  root: number | null,
  quality: ChordSegment["quality"] = "maj",
): ChordSegment => ({ start, end, root, quality: root === null ? null : quality, label: "" });

// C G Am F, one per bar at 120 BPM (2 s bars), as the backend fixture
const song = [seg(0, 2, 0), seg(2, 4, 7), seg(4, 6, 9, "min"), seg(6, 8, 5)];
const times = Array.from({ length: 16 }, (_, i) => i * 0.5);
const grid = beatGrid(
  { times, downbeats: times.filter((_, i) => i % 4 === 0), bpm: 120, beats_per_bar: 4 },
  true,
  8,
)!;

describe("accordi e tonalità", () => {
  it("names keys and transposes them with the right spelling", () => {
    expect(keyName({ tonic: 3, mode: "minor" })).toBe("Ebm");
    expect(keyName({ tonic: 3, mode: "minor" }, 1)).toBe("Em");
    expect(keyName({ tonic: 0, mode: "major" }, -1)).toBe("B");
    expect(keyName({ tonic: 0, mode: "major" }, 6)).toBe("F#");
    expect(keyName({ tonic: 9, mode: "minor" }, -1)).toBe("G#m");
    expect(keyName({ tonic: 9, mode: "minor" }, 12)).toBe("Am");
  });

  it("spells chords like the shifted key", () => {
    const ebm = { tonic: 3, mode: "minor" as const };
    expect(chordName({ root: 10, quality: "maj" }, ebm)).toBe("Bb");
    expect(chordName({ root: 6, quality: "maj" }, ebm)).toBe("Gb");
    // up one semitone: E minor, written with sharps
    expect(chordName({ root: 6, quality: "maj" }, ebm, 1)).toBe("G");
    expect(chordName({ root: 1, quality: "min" }, ebm, 1)).toBe("Dm");
    expect(chordName({ root: 10, quality: "maj" }, ebm, 1)).toBe("B");
    expect(chordName({ root: 1, quality: "maj" }, { tonic: 4, mode: "major" })).toBe("C#");
    expect(chordName({ root: null, quality: null }, ebm, 3)).toBe(NO_CHORD);
  });

  it("finds the chord playing and the next ones", () => {
    const segs = [seg(0, 1, null), ...song.map((s) => ({ ...s, start: Math.max(1, s.start) }))];
    expect(chordIndexAt(segs, -1)).toBe(-1);
    expect(chordIndexAt(segs, 0.5)).toBe(0);
    expect(chordIndexAt(segs, 4)).toBe(3);
    expect(upcoming(segs, 0, 2).map((s) => s.root)).toEqual([0, 7]);
    expect(upcoming(segs, 4, 3)).toEqual([]);
  });

  it("makes one tile per bar with its chords", () => {
    const tiles = barTiles(grid, song, 8);
    expect(tiles.map((t) => t.bar)).toEqual([1, 2, 3, 4]);
    expect(tiles.map((t) => t.chords.map((c) => c.root))).toEqual([[0], [7], [9], [5]]);
    expect(tileIndexAt(tiles, 0)).toBe(0);
    expect(tileIndexAt(tiles, 5.9)).toBe(2);
  });

  it("shows two chords in a bar that changes halfway, but not a passing chord", () => {
    const segs = [seg(0, 1, 0), seg(1, 2.2, 7), seg(2.2, 2.4, 2), seg(2.4, 8, 5)];
    const tiles = barTiles(grid, segs, 8);
    expect(tiles[0]!.chords.map((c) => c.root)).toEqual([0, 7]);
    // bar 2: G only for 0.2 s (10%) and D for 0.2 s: just F is shown
    expect(tiles[1]!.chords.map((c) => c.root)).toEqual([5]);
  });

  it("adds a pickup tile and works without beats", () => {
    const late = beatGrid(
      { times: times.map((t) => t + 1), downbeats: [1, 3, 5, 7], bpm: 120, beats_per_bar: 4 },
      true,
      9,
    )!;
    const tiles = barTiles(late, song, 9);
    expect(tiles[0]).toMatchObject({ bar: 0, start: 0, end: 1 });
    expect(barTiles(null, song, 8).map((t) => t.start)).toEqual([0, 2, 4, 6]);
    expect(barTiles(grid, [], 8)).toEqual([]);
  });

  it("spells slash basses from the root and simplifies", () => {
    const dFs = { root: 2, quality: "maj" as const, bass: 6 };
    expect(chordName(dFs, null)).toBe("D/F#");
    expect(chordName(dFs, { tonic: 2, mode: "major" }, 1)).toBe("Eb/G");
    expect(chordName({ root: 9, quality: "min7" }, null)).toBe("Am7");
    expect(chordName({ root: 9, quality: "min7" }, null, 0, true)).toBe("Am");
    expect(chordName({ root: 7, quality: "7sus4" }, null, 0, true)).toBe("G");
    expect(chordName({ root: 11, quality: "hdim7" }, null)).toBe("Bm7b5");
    expect(intervalName("Eb", 4)).toBe("G");
    expect(intervalName("F#", 4)).toBe("A#");
    expect(intervalName("C", 3)).toBe("Eb");
    expect(noteNames({ tonic: 7, mode: "major" })[6]).toBe("F#");
    expect(noteNames({ tonic: 5, mode: "major" })[10]).toBe("Bb");
  });

  it("joins neighbours that become equal when simplified", () => {
    const segs = [seg(0, 1, 9, "min"), seg(1, 2, 9, "min7"), seg(2, 3, 7, "7")];
    const out = simplifyAll(segs);
    expect(out.map((c) => [c.start, c.end, c.root, c.quality])).toEqual([
      [0, 2, 9, "min"],
      [2, 3, 7, "maj"],
    ]);
    expect(segs[1]!.quality).toBe("min7"); // the input is not changed
  });

  it("transposes chords with their bass", () => {
    expect(transpose({ root: 11, quality: "maj", bass: 3 }, 2)).toEqual({
      root: 1,
      quality: "maj",
      bass: 5,
    });
    expect(transpose({ root: null, quality: null }, 5).root).toBeNull();
    expect(sameChord({ root: 0, quality: "maj" }, { root: 0, quality: "maj", bass: null })).toBe(
      true,
    );
  });

  it("replaces a whole bar or half of it, joining equal neighbours", () => {
    const am = { root: 9, quality: "min" as const };
    // whole second bar G -> Am: joins with the Am that follows
    let out = replaceRange(song, 2, 4, am);
    expect(out.map((c) => [c.start, c.end, c.root])).toEqual([
      [0, 2, 0],
      [2, 6, 9],
      [6, 8, 5],
    ]);
    // second half of the first bar only
    out = replaceRange(song, 1, 2, { root: 5, quality: "maj" });
    expect(out.map((c) => [c.start, c.end, c.root])).toEqual([
      [0, 1, 0],
      [1, 2, 5],
      [2, 4, 7],
      [4, 6, 9],
      [6, 8, 5],
    ]);
    // a range across two chords, and "no chord"
    out = replaceRange(song, 3, 5, { root: null, quality: null });
    expect(out.map((c) => [c.start, c.end, c.root])).toEqual([
      [0, 2, 0],
      [2, 3, 7],
      [3, 5, null],
      [5, 6, 9],
      [6, 8, 5],
    ]);
    expect(replaceRange(song, 2, 2, am)).toBe(song);
  });
});
