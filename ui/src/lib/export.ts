// Export (Phase 9), pure part: what the backend has to render for a song, computed with the
// same functions that drive the audio engine (mixer gains, clicks, count-in, tuning).
// Tested in export.test.ts. The backend renders and encodes (backend pipeline/export.py).
import type { MixerSettings, SongMeta } from "./api";
import {
  DEFAULT_METRONOME,
  beatGrid,
  clickEvents,
  countInAt,
  type Analysis,
  type BeatGrid,
  type MetronomeSettings,
} from "./metronome";
import { applyMixer } from "./library";
import { isEmptyStem } from "./playlist";
import {
  CLICK_INDEX,
  TRACKS,
  UNITY_FADER,
  faderToGain,
  trackGains,
  type StemId,
  type TrackState,
} from "./stems";
import { songTuning, totalSemitones, type LoopRegion } from "./tempo";

export type ExportMode = "mix" | "tracce" | "accordi";
export type ExportFormat = "mp3" | "wav" | "flac" | "m4a" | "ogg";

export const EXPORT_MODES: Array<{ id: ExportMode; label: string }> = [
  { id: "mix", label: "Mix" },
  { id: "tracce", label: "Tracce" },
  { id: "accordi", label: "Griglia degli accordi" },
];
export const EXPORT_FORMATS: Array<{ id: ExportFormat; label: string }> = [
  { id: "mp3", label: "MP3" },
  { id: "wav", label: "WAV" },
  { id: "flac", label: "FLAC" },
  { id: "m4a", label: "M4A" },
  { id: "ogg", label: "OGG" },
];
export const SAMPLE_RATES = [44100, 48000] as const;

/** The choices of the export dialog (remembered between exports, folder included). */
export interface ExportOptions {
  mode: ExportMode;
  format: ExportFormat;
  sampleRate: (typeof SAMPLE_RATES)[number];
  metronome: boolean;
  countIn: boolean;
  /** Only the loop A-B region (single song with a loop). */
  onlyLoop: boolean;
  /** Playlist: the playlist's mixer (as in "Riproduci playlist") or each song's own. */
  mixer: "playlist" | "brano";
}

export const DEFAULT_OPTIONS: ExportOptions = {
  mode: "mix",
  format: "mp3",
  sampleRate: 44100,
  metronome: false,
  countIn: false,
  onlyLoop: false,
  mixer: "playlist",
};

/** Everything about a song that changes what is heard. */
export interface SongSource {
  song: SongMeta;
  /** Mixer tracks in TRACKS order (the metronome at CLICK_INDEX). */
  tracks: TrackState[];
  /** Master fader (0..1). */
  master: number;
  tempo: number;
  semitones: number;
  tuningHz: number;
  songTuningHz: number;
  grid: BeatGrid | null;
  metronome: MetronomeSettings;
  loop: LoopRegion | null;
}

/** One song of an export request (backend ExportSongModel). */
export interface ExportSong {
  song_id: string;
  tracks: Partial<Record<StemId, { left: number; right: number }>>;
  master: number;
  rate: number;
  semitones: number;
  pitch: number;
  tuning_hz: number | null;
  start: number;
  end: number | null;
  click: { times: number[]; kinds: number[]; left: number; right: number } | null;
  count_in: { beats: number; interval: number; offset: number; gain: number } | null;
  sound: string;
}

export interface ExportRequest {
  songs: ExportSong[];
  folder: string;
  mode: "mix" | "tracce";
  format: ExportFormat;
  sample_rate: number;
  playlist: string | null;
}

/**
 * The render request of one song, "as I hear it": stems with mute/solo/volume/pan, master,
 * tempo, key and tuning. With `metronome` the clicks are included with the metronome's
 * volume and balance even if the track is switched off; the count-in uses the same volume
 * (as in playback). Both need the beats.
 */
export function exportSong(
  src: SongSource,
  opts: Pick<ExportOptions, "metronome" | "countIn" | "onlyLoop">,
): ExportSong {
  const gains = trackGains(src.tracks);
  const tracks: ExportSong["tracks"] = {};
  src.tracks.forEach((t, i) => {
    if (i === CLICK_INDEX) return;
    const g = gains[i]!;
    if (g.left > 0 || g.right > 0) tracks[t.id as StemId] = { left: g.left, right: g.right };
  });
  const region = opts.onlyLoop && src.loop ? src.loop : null;
  const start = region ? region.start : 0;
  const click = src.tracks[CLICK_INDEX]!;
  const clickGain = faderToGain(click.fader);
  let clicks: ExportSong["click"] = null;
  if (opts.metronome && src.grid) {
    const ev = clickEvents(src.grid, src.metronome.subdivision, src.metronome.accent);
    const p = Math.max(-1, Math.min(1, click.pan));
    clicks = {
      times: Array.from(ev.times),
      kinds: Array.from(ev.kinds),
      left: clickGain * (p > 0 ? 1 - p : 1),
      right: clickGain * (p < 0 ? 1 + p : 1),
    };
  }
  const tuned = Math.abs(src.tuningHz - src.songTuningHz) > 0.05;
  return {
    song_id: src.song.id,
    tracks,
    master: faderToGain(src.master),
    rate: src.tempo,
    semitones: totalSemitones(src.semitones, src.tuningHz, src.songTuningHz),
    pitch: src.semitones,
    tuning_hz: tuned ? src.tuningHz : null,
    start,
    end: region ? region.end : null,
    click: clicks,
    count_in: opts.countIn && src.grid ? { ...countInAt(src.grid, start), gain: clickGain } : null,
    sound: src.metronome.sound,
  };
}

/** Nothing would be heard: every stem muted (or empty) and no metronome or count-in. */
export function isSilent(s: ExportSong): boolean {
  return Object.keys(s.tracks).length === 0 && !s.click && !s.count_in;
}

/** Fresh mixer tracks for a song (empty stems marked; metronome only with beats). */
export function songTracks(song: SongMeta, hasBeats: boolean): TrackState[] {
  return TRACKS.map((s) => ({
    id: s.id,
    fader: UNITY_FADER,
    pan: 0,
    muted: s.id === "click",
    solo: false,
    empty: s.id === "click" ? !hasBeats : isEmptyStem(song, s.id as StemId),
  }));
}

/**
 * A song that is not open: a saved mixer (the song's project.json or the playlist's),
 * original tempo, its own A4, optional semitones (playlist), default metronome.
 */
export function savedSource(
  song: SongMeta,
  analysis: Analysis | null,
  mixer: MixerSettings | null,
  semitones = 0,
  metronome: MetronomeSettings = DEFAULT_METRONOME,
): SongSource {
  const grid = analysis?.beats ? beatGrid(analysis.beats, metronome.smart, song.duration) : null;
  const tuning = songTuning(analysis?.key?.a4_hz);
  return {
    song,
    tracks: applyMixer(songTracks(song, !!grid), mixer),
    master: mixer?.master ?? UNITY_FADER,
    tempo: 1,
    semitones,
    tuningHz: tuning,
    songTuningHz: tuning,
    grid,
    metronome,
    loop: null,
  };
}

/** Song length in the export (tempo and region applied, count-in excluded). */
export function exportSeconds(s: ExportSong, duration: number): number {
  const end = s.end ?? duration;
  return Math.max(0, end - s.start) / s.rate;
}

/** "Esporta il mix", "Esporta le tracce", "Crea il PDF". */
export function actionLabel(mode: ExportMode, playlist: boolean): string {
  if (mode === "accordi") return playlist ? "Crea il PDF della playlist" : "Crea il PDF";
  if (playlist) return mode === "mix" ? "Esporta la playlist" : "Esporta le tracce dei brani";
  return mode === "mix" ? "Esporta il mix" : "Esporta le tracce";
}
