import { describe, expect, it } from "vitest";
import {
  KIND_ACCENT,
  KIND_BEAT,
  KIND_SUB,
  barAt,
  barLabelEvery,
  barLines,
  beatGrid,
  clickEvents,
  countInAt,
  type BeatAnalysis,
} from "./metronome";

/** 120 BPM from 1.25 s, 4/4, with a pickup of two beats (0.25 s and 0.75 s). */
function analysis(n = 18): BeatAnalysis {
  const times = Array.from({ length: n }, (_, i) => 0.25 + i * 0.5);
  return {
    times,
    downbeats: times.filter((_, i) => i >= 2 && (i - 2) % 4 === 0),
    bpm: 120,
    beats_per_bar: 4,
  };
}

describe("beat grid", () => {
  it("numbers bars from the first downbeat, pickup is bar 0", () => {
    const g = beatGrid(analysis(), true, 10)!;
    expect(Array.from(g.beatInBar.slice(0, 7))).toEqual([2, 3, 0, 1, 2, 3, 0]);
    expect(Array.from(g.bar.slice(0, 7))).toEqual([0, 0, 1, 1, 1, 1, 2]);
    expect(g.bars).toBe(4);
    expect(barAt(g, 0.1)).toEqual({ bar: 0, beat: 0 });
    expect(barAt(g, 1.3)).toEqual({ bar: 1, beat: 1 });
    expect(barAt(g, 3.3)).toEqual({ bar: 2, beat: 1 });
    expect(barLines(g).map((b) => b.bar)).toEqual([1, 2, 3, 4]);
  });

  it("starts a new bar when a downbeat is missed", () => {
    const a = analysis();
    a.downbeats = [a.downbeats[0]!]; // only the first one detected
    const g = beatGrid(a, true, 10)!;
    expect(g.bars).toBe(4);
    expect(g.beatInBar[6]).toBe(0);
  });

  it("follows the detected beats in smart mode, a steady grid otherwise", () => {
    const a = analysis();
    a.times = a.times.map((t, i) => (i > 9 ? t + (i - 9) * 0.02 : t)); // slows down
    const smart = beatGrid(a, true, 12)!;
    expect(smart.times[17]).toBeCloseTo(a.times[17]!, 6);
    const steady = beatGrid(a, false, 12)!;
    // covers the whole song: back from the anchor (1.25 s) to 0.25 s, on to the end
    expect(steady.times[0]).toBeCloseTo(0.25, 6);
    expect(steady.times[steady.times.length - 1]!).toBeLessThanOrEqual(12);
    for (let i = 1; i < steady.times.length; i++)
      expect(steady.times[i]! - steady.times[i - 1]!).toBeCloseTo(0.5, 6);
    expect(barAt(steady, 1.3)).toEqual({ bar: 1, beat: 1 });
    expect(barAt(steady, 0.3)).toEqual({ bar: 0, beat: 3 });
  });

  it("ignores a beat on the last instant of the song", () => {
    const g = beatGrid(analysis(), true, 8.75)!; // the 18th beat is at 8.75 s
    expect(g.times.length).toBe(17);
    expect(g.bars).toBe(4);
  });

  it("refuses analyses without beats", () => {
    expect(beatGrid({ times: [], downbeats: [], bpm: 0, beats_per_bar: 4 }, true, 5)).toBeNull();
  });
});

describe("clicks", () => {
  const g = beatGrid(analysis(10), true, 6)!;

  it("one per beat, accent on the downbeats", () => {
    const c = clickEvents(g, 1, true);
    expect(c.times.length).toBe(10);
    expect(Array.from(c.kinds.slice(0, 6))).toEqual([
      KIND_BEAT,
      KIND_BEAT,
      KIND_ACCENT,
      KIND_BEAT,
      KIND_BEAT,
      KIND_BEAT,
    ]);
    expect(clickEvents(g, 1, false).kinds.includes(KIND_ACCENT)).toBe(false);
  });

  it("half: every other beat; double: eighths in between", () => {
    const half = clickEvents(g, 0.5, true);
    expect(half.times.length).toBe(5);
    const dbl = clickEvents(g, 2, true);
    expect(dbl.times.length).toBe(19);
    expect(dbl.times[1]).toBeCloseTo(0.5, 6);
    expect(dbl.kinds[1]).toBe(KIND_SUB);
  });

  it("no eighth across a hole in the beats", () => {
    const a = analysis(6);
    a.times[5] = 10; // 7 s gap
    const c = clickEvents(beatGrid(a, true, 12)!, 2, false);
    expect(Array.from(c.times).some((t) => t > 3 && t < 9.9)).toBe(false);
  });
});

describe("count-in and ruler", () => {
  const g = beatGrid(analysis(), true, 10)!;

  it("lands on the next beat of the song", () => {
    expect(countInAt(g, 1.25)).toEqual({ beats: 4, interval: 0.5, offset: 0 });
    const c = countInAt(g, 1.4);
    expect(c.offset).toBeCloseTo(0.35, 6);
    expect(countInAt(g, 0).offset).toBeCloseTo(0.25, 6);
  });

  it("thins bar labels when zoomed out", () => {
    expect(barLabelEvery(2, 40)).toBe(1);
    expect(barLabelEvery(2, 4)).toBe(4);
  });
});
