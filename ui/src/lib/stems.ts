// Stem identity: label, colour (the islands of the logo) and mixer maths.
export type StemId = "vocals" | "drums" | "bass" | "guitar" | "other";

/** Mixer tracks: the stems plus the metronome. */
export type TrackId = StemId | "click";

export interface StemInfo {
  id: TrackId;
  label: string;
  color: string; // main neon tone
  glow: string; // lighter tone for highlights
}

export const STEMS: StemInfo[] = [
  { id: "vocals", label: "Voce", color: "#ff6a55", glow: "#ffb1a3" },
  { id: "drums", label: "Batteria", color: "#22c3d6", glow: "#9cf2fb" },
  { id: "bass", label: "Basso", color: "#b24cf2", glow: "#e2b1ff" },
  { id: "guitar", label: "Chitarra", color: "#3ddc7e", glow: "#b2f7cb" },
  { id: "other", label: "Altro", color: "#ffbf3c", glow: "#ffe2a3" },
];

/** The metronome track (Phase 4): clicks generated from the beats of the song. */
export const METRONOME: StemInfo = {
  id: "click",
  label: "Metronomo",
  color: "#9fb4c8",
  glow: "#e2ecf5",
};

/** Every mixer track, in display order: stems, then the metronome. */
export const TRACKS: StemInfo[] = [...STEMS, METRONOME];
export const CLICK_INDEX = STEMS.length;

export const STEM_BY_ID = Object.fromEntries(TRACKS.map((s) => [s.id, s])) as Record<
  TrackId,
  StemInfo
>;

/** Stems quieter than this (dBFS RMS) are not loaded: they are practically empty. */
export const EMPTY_STEM_DB = -50;

/** Fader position 0..1 -> linear gain. 0.8 = 0 dB, 1 = +5.8 dB, cubic taper. */
export const UNITY_FADER = 0.8;
export function faderToGain(v: number): number {
  if (v <= 0) return 0;
  const x = v / UNITY_FADER;
  return x * x * x;
}

export function gainToDb(g: number): number {
  return g <= 0 ? -Infinity : 20 * Math.log10(g);
}

export function formatDb(g: number): string {
  const db = gainToDb(g);
  if (!Number.isFinite(db) || db < -60) return "-∞";
  const r = Math.round(db * 10) / 10;
  return `${r > 0 ? "+" : ""}${r.toFixed(1)}`;
}

export interface TrackState {
  id: TrackId;
  fader: number; // 0..1
  pan: number; // -1..1
  muted: boolean;
  solo: boolean;
  empty: boolean;
}

/** Effective L/R gains for every track: mute, solo, volume and balance pan. */
export function trackGains(tracks: TrackState[]): Array<{ left: number; right: number }> {
  const anySolo = tracks.some((t) => t.solo && !t.empty);
  return tracks.map((t) => {
    const audible = !t.empty && !t.muted && (!anySolo || t.solo);
    if (!audible) return { left: 0, right: 0 };
    const g = faderToGain(t.fader);
    const p = Math.max(-1, Math.min(1, t.pan));
    return { left: g * (p > 0 ? 1 - p : 1), right: g * (p < 0 ? 1 + p : 1) };
  });
}
