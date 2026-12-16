// Beats, bars and metronome clicks from the backend analysis (analysis.json, beat_this).
// Pure functions (tested in metronome.test.ts). Times are seconds of the original song.
import type { LyricsSection } from "./lyrics";
import type { ChordAnalysis, KeyInfo } from "./chords";

export interface BeatAnalysis {
  /** Every beat. */
  times: number[];
  /** First beat of each bar (subset of times). */
  downbeats: number[];
  bpm: number;
  beats_per_bar: number;
}

export interface Analysis {
  schema_version: number;
  models: Record<string, string>;
  beats?: BeatAnalysis;
  chords?: ChordAnalysis;
  key?: KeyInfo;
  lyrics?: LyricsSection;
  /** Sections the backend still has to compute (absent or outdated). */
  missing?: string[];
}

export type Subdivision = 0.5 | 1 | 2;
export const SUBDIVISIONS: Subdivision[] = [0.5, 1, 2];

export type ClickSound = "woodblock" | "click" | "beep" | "cowbell";
export const CLICK_SOUNDS: Array<{ id: ClickSound; label: string }> = [
  { id: "woodblock", label: "Wood Block" },
  { id: "click", label: "Click" },
  { id: "beep", label: "Bip" },
  { id: "cowbell", label: "Campanaccio" },
];

export interface MetronomeSettings {
  /** true: clicks on the beats found in the song; false: steady clicks at the average BPM. */
  smart: boolean;
  subdivision: Subdivision;
  sound: ClickSound;
  /** Stronger click on the first beat of each bar. */
  accent: boolean;
  showTrack: boolean;
  /** One bar of clicks before the song starts playing. */
  countIn: boolean;
}

export const DEFAULT_METRONOME: MetronomeSettings = {
  smart: true,
  subdivision: 1,
  sound: "woodblock",
  accent: true,
  showTrack: true,
  countIn: false,
};

/** Kinds of click (engine-core uses the same numbers). */
export const KIND_BEAT = 0;
export const KIND_ACCENT = 1;
export const KIND_SUB = 2;

export interface BeatGrid {
  times: Float64Array;
  /** Position of each beat in its bar: 0 = first beat (downbeat). */
  beatInBar: Uint8Array;
  /** Bar number of each beat: 1 = first full bar, 0 or less = before it. */
  bar: Int32Array;
  beatsPerBar: number;
  bpm: number;
  /** Number of the last bar. */
  bars: number;
}

const MAX_BEATS_PER_BAR = 12;

function finish(
  times: number[],
  pos: number[],
  bars: number[],
  bpb: number,
  bpm: number,
): BeatGrid {
  return {
    times: Float64Array.from(times),
    beatInBar: Uint8Array.from(pos),
    bar: Int32Array.from(bars),
    beatsPerBar: bpb,
    bpm,
    bars: bars.length ? Math.max(0, bars[bars.length - 1]!) : 0,
  };
}

/**
 * Beats with their bar positions.
 * - smart: the detected beats (they follow tempo changes). A bar longer than the meter
 *   without a detected downbeat (a missed one) starts a new bar after `beats_per_bar`.
 * - steady: a constant grid at the average BPM, aligned to the first downbeat, over the
 *   whole song.
 */
export function beatGrid(b: BeatAnalysis, smart: boolean, duration: number): BeatGrid | null {
  const bpb = Math.min(MAX_BEATS_PER_BAR, Math.max(1, Math.round(b.beats_per_bar) || 4));
  // a beat on the very last instant of the song opens no bar
  const end = duration > 0 ? duration - 0.05 : Infinity;
  const src = b.times.filter((t) => Number.isFinite(t) && t >= 0 && t < end);
  if (src.length < 2 || !(b.bpm > 0)) return null;
  const anchor = b.downbeats.find((d) => d >= 0) ?? src[0]!;

  if (!smart) {
    const period = 60 / b.bpm;
    const first = -Math.floor(anchor / period); // beats before the anchor (as a negative index)
    const times: number[] = [];
    const pos: number[] = [];
    const bars: number[] = [];
    for (let k = first; ; k++) {
      const t = anchor + k * period;
      if (t > duration) break;
      if (t < 0) continue;
      times.push(t);
      pos.push(((k % bpb) + bpb) % bpb);
      bars.push(Math.floor(k / bpb) + 1);
    }
    return finish(times, pos, bars, bpb, b.bpm);
  }

  const down = new Set<number>();
  for (const d of b.downbeats) {
    // downbeats coincide with beats (backend snaps them): match the nearest beat
    let best = -1;
    let dist = Infinity;
    for (let i = 0; i < src.length; i++) {
      const e = Math.abs(src[i]! - d);
      if (e < dist) {
        dist = e;
        best = i;
      }
    }
    if (best >= 0 && dist < 0.08) down.add(best);
  }
  const firstDown = down.size ? Math.min(...down) : 0;
  if (!down.size) down.add(0);

  const pos: number[] = [];
  const bars: number[] = [];
  // pickup: beats before the first downbeat count backwards from it
  for (let i = 0; i < firstDown; i++) {
    const before = firstDown - i;
    pos.push((((bpb - before) % bpb) + bpb) % bpb);
    bars.push(-Math.floor((before - 1) / bpb));
  }
  let bar = 0;
  let p = 0;
  for (let i = firstDown; i < src.length; i++) {
    if (down.has(i) || p >= bpb - 1) {
      bar++;
      p = 0;
    } else p++;
    pos.push(p);
    bars.push(bar);
  }
  return finish(src, pos, bars, bpb, b.bpm);
}

export interface ClickList {
  times: Float64Array;
  kinds: Uint8Array;
}

/** Click times and kinds for the engine: subdivision (½: every other beat, 2: eighths) and accent. */
export function clickEvents(g: BeatGrid, sub: Subdivision, accent: boolean): ClickList {
  const times: number[] = [];
  const kinds: number[] = [];
  const n = g.times.length;
  const period = 60 / g.bpm;
  for (let i = 0; i < n; i++) {
    const pos = g.beatInBar[i]!;
    if (sub === 0.5 && pos % 2 === 1) continue;
    const t = g.times[i]!;
    times.push(t);
    kinds.push(accent && pos === 0 ? KIND_ACCENT : KIND_BEAT);
    if (sub === 2 && i + 1 < n) {
      const gap = g.times[i + 1]! - t;
      // no eighth across a hole in the detection (e.g. a break without beats)
      if (gap < period * 1.6) {
        times.push(t + gap / 2);
        kinds.push(KIND_SUB);
      }
    }
  }
  return { times: Float64Array.from(times), kinds: Uint8Array.from(kinds) };
}

/** Index of the last beat at or before t (-1 if none). */
export function beatIndexAt(g: BeatGrid, t: number): number {
  let lo = 0;
  let hi = g.times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (g.times[mid]! <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** Bar and beat (1-based) at t; bar 0 = before the first full bar. */
export function barAt(g: BeatGrid, t: number): { bar: number; beat: number } {
  const i = beatIndexAt(g, t + 1e-6);
  if (i < 0) return { bar: 0, beat: 0 };
  return { bar: Math.max(0, g.bar[i]!), beat: g.beatInBar[i]! + 1 };
}

/** Downbeats with their bar number (bars >= 1), for the ruler. */
export function barLines(g: BeatGrid): Array<{ time: number; bar: number }> {
  const out: Array<{ time: number; bar: number }> = [];
  for (let i = 0; i < g.times.length; i++) {
    if (g.beatInBar[i] === 0 && g.bar[i]! >= 1) out.push({ time: g.times[i]!, bar: g.bar[i]! });
  }
  return out;
}

/** Show one bar number every `n` bars so that labels stay at least `minPx` apart. */
export function barLabelEvery(secondsPerBar: number, pxPerSec: number, minPx = 30): number {
  const px = secondsPerBar * pxPerSec;
  for (const n of [1, 2, 4, 8, 16, 32, 64]) if (px * n >= minPx) return n;
  return 128;
}

export interface CountIn {
  beats: number;
  /** Beat length around the start (seconds of the song). */
  interval: number;
  /** From the start position to the next beat: the count lands on the song's pulse. */
  offset: number;
}

/** One bar of count-in before playing from `position`. */
export function countInAt(g: BeatGrid, position: number): CountIn {
  const n = g.times.length;
  let j = beatIndexAt(g, position - 1e-6) + 1; // first beat at or after position
  if (j >= n) j = n - 1;
  const interval =
    j + 1 < n ? g.times[j + 1]! - g.times[j]! : j > 0 ? g.times[j]! - g.times[j - 1]! : 60 / g.bpm;
  let offset = g.times[j]! - position;
  if (!(offset >= 0 && offset < interval)) offset = 0;
  return { beats: g.beatsPerBar, interval, offset };
}
