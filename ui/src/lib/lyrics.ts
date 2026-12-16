// Lyrics synced to the song (analysis.json, section "lyrics": LRCLIB, the voice, or text
// pasted by the user). Pure functions, tested in lyrics.test.ts. Times are seconds of
// the song; `offset` moves every line later (positive) or earlier (negative).

export interface LyricWord {
  start: number;
  end: number;
  text: string;
  /** Part of the previous word, no space before it ("l" + "'avevo"). */
  glue?: boolean;
}

export interface LyricLine {
  start: number;
  end: number;
  text: string;
  /** Word times (from the voice), when known. */
  words?: LyricWord[];
  /** Placed between its neighbours: no word of it was heard. */
  guess?: boolean;
}

export type LyricsSource = "lrclib" | "lrclib+voce" | "voce" | "testo" | "lrc";

export interface LyricsSection {
  lines: LyricLine[];
  source: LyricsSource;
  offset: number;
  language?: string;
  /** Share of the text words found in the voice (text placed on the voice). */
  match?: number;
  instrumental?: boolean;
  lrclib_id?: number;
  algorithm: number;
}

export const SOURCE_LABEL: Record<LyricsSource, string> = {
  lrclib: "da LRCLIB, già sincronizzato",
  "lrclib+voce": "testo da LRCLIB, tempi presi dalla voce",
  voce: "trascritto dalla voce",
  testo: "testo incollato, tempi presi dalla voce",
  lrc: "file LRC incollato",
};

/** Step of the "earlier / later" buttons, seconds. */
export const OFFSET_STEP = 0.25;
export const MAX_OFFSET = 30;

/** Index of the line being sung at t (-1 before the first one); offset applied. */
export function lineIndexAt(lines: LyricLine[], t: number, offset = 0): number {
  const s = t - offset;
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid]!.start <= s) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** How many words of the line have started at t (for the word-by-word highlight). */
export function wordsSung(line: LyricLine, t: number, offset = 0): number {
  if (!line.words?.length) return 0;
  const s = t - offset;
  let n = 0;
  while (n < line.words.length && line.words[n]!.start <= s) n++;
  return n;
}

/** Whether the singer is in a pause: after the end of the line and before the next. */
export function inPause(lines: LyricLine[], i: number, t: number, offset = 0): boolean {
  if (i < 0) return true;
  const line = lines[i]!;
  const next = lines[i + 1];
  // a short gap is not a pause: the line stays lit until the next one
  return t - offset > line.end + 1.5 && (!next || next.start - line.end > 3);
}

export function clampOffset(v: number): number {
  return Math.round(Math.min(MAX_OFFSET, Math.max(-MAX_OFFSET, v)) * 100) / 100;
}

/** "+0,25 s" / "−1,50 s" / "0 s". */
export function formatOffset(v: number): string {
  if (Math.abs(v) < 0.005) return "0 s";
  const n = Math.abs(v).toFixed(2).replace(".", ",");
  return `${v > 0 ? "+" : "−"}${n} s`;
}

/** Whether pasted text has LRC times ("[01:02.30] ..."), as the backend decides. */
export function looksLikeLrc(text: string): boolean {
  return (text.match(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g) ?? []).length >= 3;
}
