// Library helpers (pure): search, playlist views, busy songs and the per-song mixer.
import type { Job, MixerSettings, Playlist, SongMeta } from "./api";
import { CLICK_INDEX, TRACKS, type TrackState } from "./stems";

/** Which songs the Home shows: all of them, those in no playlist, or one playlist. */
export type LibraryView = { kind: "tutti" } | { kind: "senza" } | { kind: "playlist"; id: string };

/** Lower case without accents: "Perché" matches "perche". */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Every word of the query must appear in the title or the artist. */
export function matchesQuery(song: SongMeta, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fold(`${song.title} ${song.artist}`);
  return words.every((w) => hay.includes(w));
}

export function visibleSongs(
  songs: SongMeta[],
  playlists: Playlist[],
  view: LibraryView,
  query: string,
): SongMeta[] {
  let list = songs;
  if (view.kind === "playlist") {
    const p = playlists.find((x) => x.id === view.id);
    const byId = new Map(songs.map((s) => [s.id, s]));
    // a playlist keeps its own order (the order songs were added)
    list = p ? p.songs.map((id) => byId.get(id)).filter((s): s is SongMeta => !!s) : [];
  } else if (view.kind === "senza") {
    const inSome = new Set(playlists.flatMap((p) => p.songs));
    list = songs.filter((s) => !inSome.has(s.id));
  }
  return list.filter((s) => matchesQuery(s, query));
}

/** Playlists containing the song. */
export function playlistsOf(songId: string, playlists: Playlist[]): Playlist[] {
  return playlists.filter((p) => p.songs.includes(songId));
}

/** Songs per view, for the counters next to the playlist names (existing songs only). */
export function countIn(playlist: Playlist, songs: SongMeta[]): number {
  const ids = new Set(songs.map((s) => s.id));
  return playlist.songs.filter((id) => ids.has(id)).length;
}

const ACTIVE = new Set<Job["state"]>(["in_coda", "in_corso"]);

/** The queued or running regeneration of a song, if any. */
export function regenerating(songId: string, jobs: Job[]): Job | undefined {
  return jobs.find((j) => j.kind === "rigenera" && j.song_id === songId && ACTIVE.has(j.state));
}

/**
 * What to save of the mixer. The metronome's on/off is kept only with `metronome` (playlist
 * playback); a song's own mixer reopens with the metronome off.
 */
export function mixerOf(tracks: TrackState[], master: number, metronome = false): MixerSettings {
  const out: MixerSettings = { master, tracks: {} };
  tracks.forEach((t, i) => {
    out.tracks[t.id] = {
      fader: t.fader,
      pan: t.pan,
      muted: i === CLICK_INDEX && !metronome ? true : t.muted,
      solo: i === CLICK_INDEX ? false : t.solo,
    };
  });
  return out;
}

/** Saved mixer applied to fresh tracks (empty tracks stay as they are). */
export function applyMixer(
  tracks: TrackState[],
  mixer: MixerSettings | null,
  metronome = false,
): TrackState[] {
  if (!mixer) return tracks;
  return tracks.map((t, i) => {
    const saved = mixer.tracks[t.id];
    if (!saved) return t;
    if (i === CLICK_INDEX)
      return { ...t, fader: saved.fader, muted: metronome ? saved.muted : t.muted };
    return { ...t, fader: saved.fader, pan: saved.pan, muted: saved.muted, solo: saved.solo };
  });
}

/** The two mixers sound the same (nothing to save). */
export function sameMixer(a: MixerSettings, b: MixerSettings): boolean {
  if (a.master !== b.master) return false;
  return TRACKS.every((s) => {
    const x = a.tracks[s.id];
    const y = b.tracks[s.id];
    if (!x || !y) return x === y;
    return x.fader === y.fader && x.pan === y.pan && x.muted === y.muted && x.solo === y.solo;
  });
}
