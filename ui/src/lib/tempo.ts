// Tempo, pitch, tuning and loop maths for the "Tempo e tonalità" panel and the loop A-B.
// Pure functions (tested in tempo.test.ts).

export const TEMPO_MIN = 0.5;
export const TEMPO_MAX = 1.5;
export const SEMITONES_MAX = 12;
export const TUNING_MIN = 415;
export const TUNING_MAX = 466;
/** Reference pitch of a song until the analysis measures it. */
export const SONG_TUNING_HZ = 440;
/** Quick tempo choices shown as chips. */
export const TEMPO_PRESETS = [0.5, 0.75, 0.9, 1, 1.1];
/** Length of a new loop when it is switched on without a region (L, A, B). */
export const DEFAULT_LOOP_SEC = 5;
/** Shortest loop A-B the UI creates (the engine ignores shorter ones). */
export const MIN_LOOP_SEC = 0.25;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Tempo factor, rounded to whole percent and kept in 50..150%. */
export function clampTempo(rate: number): number {
  if (!Number.isFinite(rate)) return 1;
  return clamp(Math.round(rate * 100) / 100, TEMPO_MIN, TEMPO_MAX);
}

export function clampSemitones(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return clamp(Math.round(n), -SEMITONES_MAX, SEMITONES_MAX);
}

export function clampTuning(hz: number): number {
  if (!Number.isFinite(hz)) return SONG_TUNING_HZ;
  return clamp(Math.round(hz * 10) / 10, TUNING_MIN, TUNING_MAX);
}

/** The song's measured A4 (analysis), kept in the tuning range; 440 when unknown. */
export function songTuning(a4?: number | null): number {
  return a4 && Number.isFinite(a4) ? clampTuning(a4) : SONG_TUNING_HZ;
}

/** Total shift for the stretch: user semitones + retuning from the song's A4 to the chosen one. */
export function totalSemitones(semitones: number, tuningHz: number, songTuningHz = SONG_TUNING_HZ) {
  return semitones + 12 * Math.log2(tuningHz / songTuningHz);
}

/** Cents between the chosen tuning and the song's (e.g. 432 vs 440 -> -31.8). */
export function tuningCents(tuningHz: number, songTuningHz = SONG_TUNING_HZ): number {
  return 1200 * Math.log2(tuningHz / songTuningHz);
}

/** "100%", or "92 bpm" once the song's BPM is known (Phase 4). */
export function formatTempo(rate: number, bpm?: number | null): string {
  if (bpm && bpm > 0) return `${Math.round(bpm * rate)} bpm`;
  return `${Math.round(rate * 100)}%`;
}

export function formatSemitones(n: number): string {
  if (n === 0) return "Originale";
  const sign = n > 0 ? "+" : "−";
  const a = Math.abs(n);
  return `${sign}${a} ${a === 1 ? "semitono" : "semitoni"}`;
}

export function formatHz(hz: number): string {
  return Number.isInteger(hz) ? `${hz}` : hz.toFixed(1).replace(".", ",");
}

/** Short summary for the transport pill: "100% · 0" style. */
export function pitchShort(n: number): string {
  return n === 0 ? "0" : n > 0 ? `+${n}` : `−${-n}`;
}

export interface LoopRegion {
  start: number;
  end: number;
}

/** Orders A and B, clamps them to the song and rejects regions that are too short. */
export function normalizeLoop(a: number, b: number, duration: number): LoopRegion | null {
  if (!Number.isFinite(a) || !Number.isFinite(b) || duration <= 0) return null;
  const start = clamp(Math.min(a, b), 0, duration);
  const end = clamp(Math.max(a, b), 0, duration);
  return end - start >= MIN_LOOP_SEC ? { start, end } : null;
}

/** Tempo marking from BPM (used once BPM is known). */
export function tempoMarking(bpm: number): string {
  if (bpm < 60) return "Largo";
  if (bpm < 66) return "Larghetto";
  if (bpm < 76) return "Adagio";
  if (bpm < 108) return "Andante";
  if (bpm < 120) return "Moderato";
  if (bpm < 156) return "Allegro";
  if (bpm < 176) return "Vivace";
  return "Presto";
}
