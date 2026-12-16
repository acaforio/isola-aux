// Playlist playback ("Riproduci playlist"): the songs of a playlist one after the other
// on the "palco" screen. The player store holds the song playing now (one audio engine);
// this store holds the queue and prepares the next song PRELOAD_SEC before the end of the
// current one (tracks downloaded in the background, swapped into the engine at the end).
// Settings (mixer, lyrics, shuffle, repeat, key) belong to the playlist and are saved with
// it, never in the songs' own project.json.
import { create } from "zustand";
import { api, type SongMeta } from "../lib/api";
import { mixerOf, regenerating, sameMixer } from "../lib/library";
import {
  RESTART_SEC,
  missingAudible,
  nextPlayable,
  playOrder,
  prevPlayable,
  shouldPrepare,
  stemsToLoad,
  withDefaults,
  type PlayerSettings,
  type RepeatMode,
} from "../lib/playlist";
import { useLibrary } from "./library";
import { engine, songEnded, usePlayer, type SongBundle } from "./player";

/** State of the next song's download. */
export type NextState = "carico" | "pronto" | "errore";

interface PlaylistPlayerState {
  active: boolean;
  playlistId: string | null;
  name: string;
  /** Song ids in the order they play (shuffled or not). */
  order: string[];
  /** Position in `order` of the song playing now. */
  index: number;
  settings: PlayerSettings;
  /** Something the user waits for (no sound meanwhile), e.g. "Carico «Onda Lunga»…". */
  busy: string | null;
  /** The next song being prepared or ready. */
  upcoming: { songId: string; state: NextState } | null;
  /** The last song ended (repeat off). */
  finished: boolean;

  /** Starts the playback of a playlist (from `fromSong`, else from the first song). */
  start(playlistId: string, settings: PlayerSettings, fromSong?: string): Promise<void>;
  playAt(index: number, autoplay?: boolean): Promise<void>;
  next(): Promise<void>;
  prev(): Promise<void>;
  /** From the first playable song again (after the end of the playlist). */
  restart(): Promise<void>;
  stop(): void;
  exit(): void;
  setShuffle(on: boolean): void;
  setRepeat(mode: RepeatMode): void;
  setLyrics(on: boolean): void;
  /** A song is deleted or regenerated: it must not play (stops if it is the current one). */
  forget(songId: string): void;
}

interface Pending {
  songId: string;
  tracks: string[];
  abort: AbortController;
  promise: Promise<SongBundle>;
  bundle?: SongBundle;
}

let pending: Pending | null = null;
/** Bumped by every start of a song: older async work sees it and gives up. */
let generation = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let reloading = false;

const SAVE_MS = 800;

function songOf(id: string): SongMeta | undefined {
  return useLibrary.getState().songs.find((s) => s.id === id);
}

function playable(id: string): boolean {
  const s = songOf(id);
  return !!s && s.status === "pronto" && !regenerating(id, useLibrary.getState().jobs);
}

function dropPending(): void {
  pending?.abort.abort();
  pending = null;
}

/** Metadata, analysis and the tracks to hear (muted ones are not downloaded). */
function prepare(songId: string, settings: PlayerSettings): Pending {
  const abort = new AbortController();
  const known = songOf(songId);
  const tracks = known ? stemsToLoad(known, settings.mixer) : [];
  const promise = (async () => {
    const song = known ?? (await api.song(songId));
    const list = known ? tracks : stemsToLoad(song, settings.mixer);
    const [analysis, pcm] = await Promise.all([
      api.analysis(songId).catch(() => null),
      engine().prepare(songId, list, abort.signal),
    ]);
    return { song, analysis, pcm };
  })();
  const p: Pending = { songId, tracks, abort, promise };
  promise.then(
    (b) => (p.bundle = b),
    () => undefined,
  );
  return p;
}

export const usePlaylistPlayer = create<PlaylistPlayerState>((set, get) => {
  const toast = (text: string, kind?: "info" | "errore") => usePlayer.getState().toast(text, kind);

  const save = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      const { playlistId, settings } = get();
      if (!playlistId) return;
      api
        .savePlayer(playlistId, settings)
        .then((p) =>
          useLibrary.setState({
            playlists: useLibrary.getState().playlists.map((x) => (x.id === p.id ? p : x)),
          }),
        )
        .catch(() => undefined); // e.g. the playlist was deleted meanwhile
    }, SAVE_MS);
  };
  const patchSettings = (patch: Partial<PlayerSettings>) => {
    set({ settings: { ...get().settings, ...patch } });
    save();
  };

  /** The next song to play after the current one, if any (not the same song again). */
  const nextIndex = (): number | null => {
    const { order, index, settings } = get();
    const i = nextPlayable(order, index, settings.repeat, true, playable);
    return i === null || i === index ? null : i;
  };

  const prepareNext = () => {
    const i = nextIndex();
    if (i === null) {
      set({ upcoming: null });
      return;
    }
    const songId = get().order[i]!;
    if (pending?.songId === songId) return;
    dropPending();
    const p = prepare(songId, get().settings);
    pending = p;
    set({ upcoming: { songId, state: "carico" } });
    p.promise.then(
      () => pending === p && set({ upcoming: { songId, state: "pronto" } }),
      (e: Error) => {
        if (pending !== p || e.name === "AbortError") return;
        set({ upcoming: { songId, state: "errore" } });
      },
    );
  };

  /** Every half second: time to download the next song? */
  const tick = () => {
    const { active, busy } = get();
    const player = usePlayer.getState();
    if (!active || busy || !player.song || player.loading !== null) return;
    if (pending || !shouldPrepare(engine().position(), player.duration)) return;
    prepareNext();
  };

  const onEnded = () => {
    const { active, busy, order, index, settings } = get();
    if (!active || busy) return;
    const i = nextPlayable(order, index, settings.repeat, true, playable);
    if (i === null) {
      set({ finished: true, upcoming: null });
    } else if (i === index) {
      // the same song again (repeat "brano", or "tutta" with one playable song)
      const player = usePlayer.getState();
      player.seek(0);
      player.togglePlay();
    } else void get().playAt(i, true);
  };
  songEnded.add(onEnded);

  /** Reloads the current song keeping the position (a muted track was switched on). */
  const reloadCurrent = async () => {
    if (reloading) return;
    reloading = true;
    const player = usePlayer.getState();
    const song = player.song;
    try {
      if (!song) return;
      const at = engine().position();
      const wasPlaying = player.playing;
      const gen = ++generation;
      set({ busy: "Carico le tracce…" });
      const b = await prepare(song.id, get().settings).promise;
      if (gen !== generation) return;
      await usePlayer.getState().startPrepared(b, {
        mixer: get().settings.mixer,
        semitones: get().settings.semitones,
        autoplay: false,
      });
      usePlayer.getState().seek(at);
      if (wasPlaying) usePlayer.getState().togglePlay();
    } catch (e) {
      toast(`Traccia non caricata: ${(e as Error).message}`, "errore");
    } finally {
      reloading = false;
      set({ busy: null });
    }
  };

  // the mixer and the key of the palco are the playlist's: save them, and load a track
  // that was muted when the song started if it is switched on
  usePlayer.subscribe((p, before) => {
    if (!get().active || !p.playlistMode || !p.song) return;
    if (
      p.tracks === before.tracks &&
      p.master === before.master &&
      p.semitones === before.semitones
    )
      return;
    const mixer = mixerOf(p.tracks, p.master, true);
    const { settings } = get();
    if (!sameMixer(mixer, settings.mixer) || p.semitones !== settings.semitones) {
      patchSettings({ mixer, semitones: p.semitones });
      // the prepared next song may lack a track switched on now
      const want = pending && songOf(pending.songId);
      if (pending && want && stemsToLoad(want, mixer).join() !== pending.tracks.join()) {
        dropPending();
        set({ upcoming: null });
      }
    }
    if (p.tracks !== before.tracks && missingAudible(p.tracks, p.engineIndex)) void reloadCurrent();
  });

  return {
    active: false,
    playlistId: null,
    name: "",
    order: [],
    index: 0,
    settings: withDefaults(undefined),
    busy: null,
    upcoming: null,
    finished: false,

    async start(playlistId, settings, fromSong) {
      const playlist = useLibrary.getState().playlists.find((p) => p.id === playlistId);
      if (!playlist) return;
      const player = usePlayer.getState();
      if (player.song) player.closeSong(); // the song's own mixer is saved first
      dropPending();
      const order = playOrder(playlist.songs, settings.shuffle, fromSong);
      let index = fromSong ? Math.max(0, order.indexOf(fromSong)) : 0;
      if (!playable(order[index] ?? "")) {
        const i = nextPlayable(order, index, "tutta", false, playable);
        if (i === null) {
          toast("Nessun brano pronto da riprodurre in questa playlist", "errore");
          return;
        }
        index = i;
      }
      set({
        active: true,
        playlistId,
        name: playlist.name,
        order,
        index,
        settings,
        busy: null,
        upcoming: null,
        finished: false,
      });
      save();
      usePlayer.setState({ view: "palco", playlistMode: true });
      timer ??= setInterval(tick, 500);
      await get().playAt(index, true);
    },

    async playAt(index, autoplay = true) {
      const songId = get().order[index];
      if (songId === undefined || !get().active) return;
      const gen = ++generation;
      const title = songOf(songId)?.title ?? "brano";
      // a download that failed in the background is tried once more
      const reuse = pending?.songId === songId && get().upcoming?.state !== "errore";
      set({ index, finished: false, busy: `Carico «${title}»…`, upcoming: null });
      try {
        let p = reuse ? pending : null;
        if (!p) {
          dropPending();
          p = prepare(songId, get().settings);
        }
        pending = null;
        const b = p.bundle ?? (await p.promise);
        if (gen !== generation || !get().active) return;
        await usePlayer.getState().startPrepared(b, {
          mixer: get().settings.mixer,
          semitones: get().settings.semitones,
          autoplay,
        });
        set({ busy: null });
        tick(); // a short song prepares its successor at once
      } catch (e) {
        if (gen !== generation || (e as Error).name === "AbortError") return;
        set({ busy: null });
        toast(`«${title}» non si può riprodurre: ${(e as Error).message}`, "errore");
        const i = nextIndex();
        if (i !== null && i !== index) void get().playAt(i, autoplay);
      }
    },

    async next() {
      const { order, index, settings, finished } = get();
      const i = nextPlayable(order, index, settings.repeat, false, playable);
      if (i === null) return;
      await get().playAt(i, usePlayer.getState().playing || finished);
    },

    async prev() {
      const player = usePlayer.getState();
      if (engine().position() > RESTART_SEC) {
        player.seek(0);
        return;
      }
      const { order, index, settings } = get();
      const i = prevPlayable(order, index, settings.repeat, playable);
      if (i === null) {
        player.seek(0);
        return;
      }
      await get().playAt(i, player.playing);
    },

    async restart() {
      const { order } = get();
      const i = nextPlayable(order, order.length - 1, "tutta", false, playable);
      if (i !== null) await get().playAt(i, true);
    },

    stop() {
      usePlayer.getState().stop();
    },

    exit() {
      generation++;
      dropPending();
      if (timer) clearInterval(timer);
      timer = null;
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
        const { playlistId, settings } = get();
        if (playlistId) api.savePlayer(playlistId, settings).catch(() => undefined);
      }
      set({ active: false, busy: null, upcoming: null, finished: false });
      const player = usePlayer.getState();
      if (player.playlistMode) player.closeSong();
    },

    setShuffle(on) {
      const { order, index, playlistId } = get();
      const current = order[index];
      const playlist = useLibrary.getState().playlists.find((p) => p.id === playlistId);
      const songs = playlist?.songs ?? order;
      const next = playOrder(songs, on, current);
      dropPending();
      set({ order: next, index: Math.max(0, next.indexOf(current ?? "")), upcoming: null });
      patchSettings({ shuffle: on });
    },

    setRepeat(mode) {
      dropPending();
      set({ upcoming: null });
      patchSettings({ repeat: mode });
    },

    setLyrics(on) {
      patchSettings({ lyrics: on });
    },

    forget(songId) {
      if (!get().active) return;
      if (pending?.songId === songId) {
        dropPending();
        set({ upcoming: null });
      }
      if (usePlayer.getState().song?.id === songId) get().exit();
    },
  };
});
