// Playlist playback (pure): queue order, shuffle, repeat, when to prepare the next song,
// which tracks to download. Driven by store/playlist.ts.
import type { MixerSettings, SongMeta } from "./api";
import { CLICK_INDEX, EMPTY_STEM_DB, STEMS, TRACKS, UNITY_FADER, type StemId } from "./stems";
import type { TrackState } from "./stems";

/** "no": stop at the end; "tutta": start the playlist again; "brano": repeat the song. */
export type RepeatMode = "no" | "tutta" | "brano";

/** Settings of a playlist playback, saved with the playlist (libreria.json). */
export interface PlayerSettings {
  mixer: MixerSettings;
  lyrics: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  semitones: number;
}

/** The next song starts downloading this many seconds before the end of the current one. */
export const PRELOAD_SEC = 20;
/** "Previous" restarts the song when it has played longer than this. */
export const RESTART_SEC = 3;

export function defaultSettings(): PlayerSettings {
  const tracks: MixerSettings["tracks"] = {};
  for (const t of TRACKS)
    tracks[t.id] = { fader: UNITY_FADER, pan: 0, muted: t.id === "click", solo: false };
  return {
    mixer: { master: UNITY_FADER, tracks },
    lyrics: true,
    shuffle: false,
    repeat: "no",
    semitones: 0,
  };
}

/** Saved settings completed with the defaults (tracks missing in an older file). */
export function withDefaults(saved: Partial<PlayerSettings> | undefined): PlayerSettings {
  const d = defaultSettings();
  if (!saved) return d;
  return {
    ...d,
    ...saved,
    mixer: {
      master: saved.mixer?.master ?? d.mixer.master,
      tracks: { ...d.mixer.tracks, ...saved.mixer?.tracks },
    },
  };
}

/** Fisher-Yates with an injectable random source (tests). */
export function shuffled<T>(items: readonly T[], rnd: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Play order of the playlist. In shuffle the song to start from (if any) comes first and
 * the others follow in random order.
 */
export function playOrder(
  songIds: readonly string[],
  shuffle: boolean,
  first?: string,
  rnd: () => number = Math.random,
): string[] {
  if (!shuffle) return [...songIds];
  if (first === undefined || !songIds.includes(first)) return shuffled(songIds, rnd);
  return [
    first,
    ...shuffled(
      songIds.filter((id) => id !== first),
      rnd,
    ),
  ];
}

/**
 * Position after `index`. `auto`: the song ended by itself (repeat "brano" plays it
 * again); otherwise the user pressed "next" (repeat "brano" goes on like "tutta").
 * null: nothing after it.
 */
export function nextPosition(
  length: number,
  index: number,
  repeat: RepeatMode,
  auto: boolean,
): number | null {
  if (length === 0) return null;
  if (auto && repeat === "brano") return index;
  if (index + 1 < length) return index + 1;
  return repeat === "no" ? null : 0;
}

export function prevPosition(length: number, index: number, repeat: RepeatMode): number | null {
  if (length === 0) return null;
  if (index > 0) return index - 1;
  return repeat === "no" ? null : length - 1;
}

/** Like nextPosition, skipping songs that cannot be played (not ready, deleted...). */
export function nextPlayable(
  order: readonly string[],
  index: number,
  repeat: RepeatMode,
  auto: boolean,
  playable: (id: string) => boolean,
): number | null {
  let i: number | null = index;
  for (let n = 0; n < order.length; n++) {
    i = nextPosition(order.length, i, repeat, auto);
    if (i === null) return null;
    if (playable(order[i]!)) return i;
    if (auto && repeat === "brano") return null; // the song itself is gone
  }
  return null;
}

export function prevPlayable(
  order: readonly string[],
  index: number,
  repeat: RepeatMode,
  playable: (id: string) => boolean,
): number | null {
  let i: number | null = index;
  for (let n = 0; n < order.length; n++) {
    i = prevPosition(order.length, i, repeat);
    if (i === null) return null;
    if (playable(order[i]!)) return i;
  }
  return null;
}

/** Time to download the next song (also at once for songs shorter than the lead). */
export function shouldPrepare(position: number, duration: number, lead = PRELOAD_SEC): boolean {
  return duration - position <= lead;
}

/** A stem with (practically) nothing in it: not loaded, shown as "vuota". */
export function isEmptyStem(song: SongMeta, id: StemId): boolean {
  return !song.stems.includes(id) || (song.stem_levels_db?.[id] ?? 0) < EMPTY_STEM_DB;
}

/** Stems to download for a playlist song: not empty and not muted for the whole playlist. */
export function stemsToLoad(song: SongMeta, mixer: MixerSettings): StemId[] {
  return STEMS.map((s) => s.id as StemId).filter(
    (id) => !isEmptyStem(song, id) && !mixer.tracks[id]?.muted,
  );
}

/**
 * A track that should be heard but was not downloaded (it was muted when the song was
 * loaded): the song has to be loaded again.
 */
export function missingAudible(tracks: TrackState[], engineIndex: number[]): boolean {
  const solo = tracks.some((t, i) => i !== CLICK_INDEX && t.solo);
  return tracks.some(
    (t, i) =>
      i !== CLICK_INDEX && !t.empty && (engineIndex[i] ?? -1) < 0 && !t.muted && (!solo || t.solo),
  );
}
