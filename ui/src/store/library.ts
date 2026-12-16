// Library (songs on disk, user playlists) and live processing jobs from the backend.
import { create } from "zustand";
import { api, type Job, type Playlist, type SongMeta } from "../lib/api";
import type { LibraryView } from "../lib/library";
import { usePlayer } from "./player";
import { usePlaylistPlayer } from "./playlist";

interface LibraryState {
  songs: SongMeta[];
  playlists: Playlist[];
  jobs: Job[];
  loaded: boolean;
  /** What the Home shows, and the search text. */
  view: LibraryView;
  query: string;
  refresh(): Promise<void>;
  start(): () => void;
  importSource(source: string): Promise<void>;
  cancel(jobId: string): Promise<void>;
  /** Adds or replaces a job just started elsewhere (before the next live update). */
  upsertJob(job: Job): void;
  setView(view: LibraryView): void;
  setQuery(query: string): void;
  createPlaylist(name: string): Promise<Playlist>;
  renamePlaylist(id: string, name: string): Promise<void>;
  /** Deletes the playlist only: its songs stay in the library. */
  deletePlaylist(id: string): Promise<void>;
  setInPlaylist(playlistId: string, songId: string, member: boolean): Promise<void>;
  /** Deletes the song and everything saved for it (closing it first if open). */
  deleteSong(id: string): Promise<void>;
  /** Starts the song again from its original audio (closing it first if open). */
  regenerateSong(id: string, opts: { analysis: boolean; lyrics: boolean }): Promise<void>;
  editSong(id: string, meta: { title?: string; artist?: string }): Promise<void>;
}

/** A song that is being changed on disk must not stay loaded in the player (nor wait
 * as the next song of a playlist playback). */
function closeIfOpen(id: string): void {
  usePlaylistPlayer.getState().forget(id);
  const player = usePlayer.getState();
  if (player.song?.id === id) player.closeSong();
}

export const useLibrary = create<LibraryState>((set, get) => ({
  songs: [],
  playlists: [],
  jobs: [],
  loaded: false,
  view: { kind: "tutti" },
  query: "",

  async refresh() {
    const [songs, playlists] = await Promise.all([api.songs(), api.playlists()]);
    set({ songs, playlists, loaded: true });
    // a playlist shown by the Home may have been deleted
    const v = get().view;
    if (v.kind === "playlist" && !playlists.some((p) => p.id === v.id))
      set({ view: { kind: "tutti" } });
  },

  start() {
    void get().refresh();
    let lastStates = new Map<string, string>();
    return api.watchJobs((jobs) => {
      // a job that finished (or created its song) changes the library
      const changed = jobs.some(
        (j) =>
          lastStates.get(j.id) !== j.state ||
          (j.song_id && !get().songs.some((s) => s.id === j.song_id)),
      );
      lastStates = new Map(jobs.map((j) => [j.id, j.state]));
      set({ jobs });
      if (changed) void get().refresh();
    });
  },

  async importSource(source) {
    const job = await api.importSource(source);
    set({ jobs: [...get().jobs.filter((j) => j.id !== job.id), job] });
  },

  upsertJob(job) {
    set({ jobs: [...get().jobs.filter((j) => j.id !== job.id), job] });
  },

  async cancel(jobId) {
    await api.cancelJob(jobId);
  },

  setView: (view) => set({ view }),
  setQuery: (query) => set({ query }),

  async createPlaylist(name) {
    const p = await api.createPlaylist(name);
    set({ playlists: [...get().playlists, p] });
    return p;
  },
  async renamePlaylist(id, name) {
    const p = await api.renamePlaylist(id, name);
    set({ playlists: get().playlists.map((x) => (x.id === id ? p : x)) });
  },
  async deletePlaylist(id) {
    await api.deletePlaylist(id);
    const v = get().view;
    set({
      playlists: get().playlists.filter((x) => x.id !== id),
      view: v.kind === "playlist" && v.id === id ? { kind: "tutti" } : v,
    });
  },
  async setInPlaylist(playlistId, songId, member) {
    const p = await api.setInPlaylist(playlistId, songId, member);
    set({ playlists: get().playlists.map((x) => (x.id === playlistId ? p : x)) });
  },

  async deleteSong(id) {
    closeIfOpen(id);
    await api.deleteSong(id);
    set({
      songs: get().songs.filter((s) => s.id !== id),
      playlists: get().playlists.map((p) => ({ ...p, songs: p.songs.filter((s) => s !== id) })),
    });
  },
  async regenerateSong(id, opts) {
    closeIfOpen(id);
    const job = await api.regenerateSong(id, opts);
    set({ jobs: [...get().jobs.filter((j) => j.id !== job.id), job] });
  },
  async editSong(id, meta) {
    const player = usePlayer.getState();
    if (player.song?.id === id) await player.editSongMeta(meta);
    else await api.editSong(id, meta);
    await get().refresh();
  },
}));
