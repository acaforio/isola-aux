// Player state: open song, mixer, transport, view. The audio engine is a singleton
// driven from here; fast-changing values (position, levels) are read per frame
// from `engine` and `meters` instead of living in React state.
import { create } from "zustand";
import { renderClick } from "../audio/clicks";
import { CLICK_TRACK } from "../audio/engine-core";
import { AudioEngine, SAMPLE_RATE, type EngineStatus, type PreparedSong } from "../audio/engine";
import { api, bridge, type Job, type MixerSettings, type Peaks, type SongMeta } from "../lib/api";
import { applyMixer, mixerOf, sameMixer } from "../lib/library";
import { isEmptyStem } from "../lib/playlist";
import {
  keyName,
  type ChordAnalysis,
  type ChordMethod,
  type ChordSegment,
  type KeyInfo,
} from "../lib/chords";
import { clampOffset, type LyricsSection } from "../lib/lyrics";
import {
  DEFAULT_METRONOME,
  beatGrid,
  clickEvents,
  countInAt,
  type Analysis,
  type BeatAnalysis,
  type BeatGrid,
  type MetronomeSettings,
} from "../lib/metronome";
import { onFrame } from "../lib/raf";
import {
  CLICK_INDEX,
  TRACKS,
  UNITY_FADER,
  faderToGain,
  trackGains,
  type TrackState,
} from "../lib/stems";
import {
  DEFAULT_LOOP_SEC,
  SONG_TUNING_HZ,
  songTuning,
  clampSemitones,
  clampTempo,
  clampTuning,
  normalizeLoop,
  totalSemitones,
  type LoopRegion,
} from "../lib/tempo";

/** Decaying peak meters per track (index = TRACKS order) + master. */
export const meters = {
  stems: new Float32Array(TRACKS.length),
  master: 0,
};

export interface Toast {
  id: number;
  kind: "info" | "errore";
  text: string;
}

export interface AnalysisJob {
  state: "in_coda" | "in_corso" | "errore";
  progress: number;
  /** Backend step running now: "battute", "accordi"… or "Scarico il modello …". */
  step: string;
  /** What was asked. */
  beats: boolean;
  chords: boolean;
  lyrics?: boolean;
}

export interface AnalysisRequest {
  beats?: boolean;
  chords?: boolean;
  method?: ChordMethod;
}

/** A playlist song ready to start: metadata, analysis and downloaded tracks. */
export interface SongBundle {
  song: SongMeta;
  analysis: Analysis | null;
  pcm: PreparedSong;
}

/** Called when the song plays to its end (playlist playback goes on from here). */
export const songEnded = new Set<() => void>();

interface PlayerState {
  /** "palco": the playlist playback screen. */
  view: "home" | "editor" | "palco";
  /** The open song belongs to a playlist playback (store/playlist.ts): its mixer is the
   * playlist's, not saved in the song's project.json. */
  playlistMode: boolean;
  song: SongMeta | null;
  peaks: Peaks | null;
  tracks: TrackState[];
  /** track index -> engine stem index (-1 when not loaded: empty stem) */
  engineIndex: number[];
  master: number;
  playing: boolean;
  duration: number;
  loading: number | null;
  engineStatus: EngineStatus;
  pxPerSec: number | null; // null = fit the whole song
  scrollSec: number;
  toasts: Toast[];
  /** Tempo factor (1 = original), semitones (±12) and chosen A4 tuning in Hz. */
  tempo: number;
  semitones: number;
  tuningHz: number;
  /** Loop A-B region (seconds) and whether it repeats. */
  loop: LoopRegion | null;
  loopOn: boolean;
  /** Beats of the open song (analysis.json), null until analysed. */
  analysis: BeatAnalysis | null;
  /** Background analysis (beats, chords, key) of the open song, when running or failed. */
  analysisJob: AnalysisJob | null;
  /** Chords of the open song (analysis.json), null until analysed. */
  chords: ChordSegment[] | null;
  /** Key and measured A4 of the open song, null until analysed. */
  key: KeyInfo | null;
  /** The song's own A4 (measured; 440 until known): "Originale" in the tuning control. */
  songTuningHz: number;
  /** How the chords were obtained, and whether they were corrected by hand. */
  chordsInfo: Pick<ChordAnalysis, "method" | "edited"> & {
    /** The recognised chords are kept and can come back. */
    canRestore: boolean;
    sheetShift: number;
  };
  /** Chords panel open. */
  chordsPanel: boolean;
  /** Chord display: simple families (Am7 -> Am) and guitar diagrams. */
  chordView: { simplified: boolean; diagrams: boolean };
  /** "Incolla o importa accordi" dialog open. */
  chordImportOpen: boolean;
  /** Lyrics synced to the song (null: not searched yet). */
  lyrics: LyricsSection | null;
  lyricsPanel: boolean;
  lyricsImportOpen: boolean;
  /** Beats with bar positions for the current metronome mode (smart or steady). */
  grid: BeatGrid | null;
  metronome: MetronomeSettings;

  goHome(): void;
  goEditor(): void;
  openSong(id: string): Promise<void>;
  /** Puts a prepared playlist song in the engine at once (playlist playback). */
  startPrepared(
    b: SongBundle,
    opts: { mixer: MixerSettings; semitones: number; autoplay: boolean },
  ): Promise<void>;
  closeSong(): void;
  togglePlay(): void;
  /** Stops and goes back to the start: point A when the loop is on, else 0. */
  stop(): void;
  /** Goes back to the start (point A when the loop is on), keeping play/pause. */
  toStart(): void;
  seek(seconds: number): void;
  skip(delta: number): void;
  setFader(i: number, v: number): void;
  setPan(i: number, v: number): void;
  toggleMute(i: number): void;
  toggleSolo(i: number): void;
  resetMixer(): void;
  /** Rebuilds the whole audio output (new AudioContext), keeping position and mixer. */
  restartAudio(): void;
  setMaster(v: number): void;
  setTempo(rate: number): void;
  setSemitones(n: number): void;
  setTuning(hz: number): void;
  resetTempoPitch(): void;
  /** Sets (or clears, with null) the loop region; `on` also switches the repeat. */
  setLoop(region: LoopRegion | null, on?: boolean): void;
  toggleLoop(): void;
  /** Puts A or B at the playhead. */
  setLoopPoint(which: "a" | "b"): void;
  setMetronome(patch: Partial<MetronomeSettings>): void;
  /** Metronome on/off (= mute of the metronome track). */
  toggleMetronome(): void;
  /** Runs the analysis of the open song in the backend, on request: beats, chords or both. */
  startAnalysis(opts?: AnalysisRequest): Promise<void>;
  /** Chords from a song sheet pasted by the user, aligned to the song. */
  importChordsText(text: string): Promise<void>;
  /** Chords from a timed .lab file. */
  importChordsLab(text: string): Promise<void>;
  /** Saves manually corrected chords (the automatic ones are kept). */
  saveChords(segments: ChordSegment[]): Promise<void>;
  /** Drops the manual corrections. */
  restoreChords(): Promise<void>;
  toggleChordsPanel(): void;
  setChordView(patch: Partial<PlayerState["chordView"]>): void;
  setChordImportOpen(open: boolean): void;
  toggleLyricsPanel(): void;
  setLyricsImportOpen(open: boolean): void;
  /** Lyrics search: LRCLIB, else the voice; `voice`: transcribe the voice directly. */
  findLyrics(opts?: { artist?: string; title?: string; voice?: boolean }): Promise<void>;
  /** Lyrics pasted by the user (plain text placed on the voice, or LRC). */
  importLyrics(text: string): Promise<void>;
  /** All lines earlier/later (seconds); saved shortly after the last change. */
  setLyricsOffset(offset: number): void;
  /** Title and artist of the open song. */
  editSongMeta(meta: { title?: string; artist?: string }): Promise<void>;
  setZoom(pxPerSec: number | null, anchorSec?: number, anchorX?: number): void;
  setScroll(sec: number): void;
  toast(text: string, kind?: Toast["kind"]): void;
  dismiss(id: number): void;
}

const freshTracks = (): TrackState[] =>
  TRACKS.map((s) => ({
    id: s.id,
    fader: UNITY_FADER,
    pan: 0,
    // the metronome starts switched off; it has nothing to play until the beats are known
    muted: s.id === "click",
    solo: false,
    empty: s.id === "click",
  }));

/** "mezzo tono sopra", "2 semitoni sotto"... (how far the sheet was from the audio). */
export function shiftWords(semitones: number): string {
  const n = Math.abs(semitones);
  const size = n === 1 ? "mezzo tono" : n === 2 ? "un tono" : `${n} semitoni`;
  return `${size} ${semitones > 0 ? "sopra" : "sotto"}`;
}

let offsetTimer: ReturnType<typeof setTimeout> | null = null;

/** Per-song mixer autosave (project.json): what was last saved and the pending write. */
const MIXER_SAVE_MS = 600;
const mixerSave: {
  songId: string | null;
  saved: MixerSettings | null;
  timer: ReturnType<typeof setTimeout> | null;
} = { songId: null, saved: null, timer: null };

/** Toast after a lyrics search: where the text and its times come from. */
function lyricsMessage(l: LyricsSection | undefined): string {
  if (!l) return "Testo non trovato";
  if (l.instrumental) return "Secondo LRCLIB questo brano è strumentale";
  const doubt =
    l.match !== undefined && l.match < 0.4
      ? ". Molte parole non si sentono nella voce: i tempi possono essere imprecisi"
      : "";
  switch (l.source) {
    case "lrclib":
      return `Testo trovato su LRCLIB, già sincronizzato (${l.lines.length} righe)`;
    case "lrclib+voce":
      return `Testo trovato su LRCLIB, tempi presi dalla voce${doubt}`;
    case "voce":
      return "Testo non trovato online: trascritto dalla voce, controlla le parole";
    case "lrc":
      return `Testo LRC caricato (${l.lines.length} righe)`;
    default:
      return `Testo sistemato sulla voce${doubt}`;
  }
}

const chordsInfoOf = (c: ChordAnalysis | undefined): PlayerState["chordsInfo"] => ({
  method: c?.method,
  edited: !!c?.edited,
  canRestore: !!c?.auto,
  sheetShift: c?.sheet_shift ?? 0,
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let toastId = 0;

/** The engine instance (created with the store). */
export const engineRef: { current: AudioEngine | null } = { current: null };
export const engine = (): AudioEngine => engineRef.current!;

// meters fall back smoothly between engine ticks (and to zero when paused)
onFrame(() => {
  for (let i = 0; i < meters.stems.length; i++) meters.stems[i]! *= 0.9;
  meters.master *= 0.9;
});

export const usePlayer = create<PlayerState>((set, get) => {
  const engine = new AudioEngine({
    log: (msg) => bridge()?.log(msg),
    tick: ({ levels }) => {
      const idx = get().engineIndex;
      let m = 0;
      for (let i = 0; i < idx.length; i++) {
        const e = idx[i]!;
        const v = e >= 0 ? levels[e]! : 0;
        meters.stems[i] = Math.max(v, meters.stems[i]!);
        m = Math.max(m, v);
      }
      meters.master = Math.max(m, meters.master);
    },
    ended: () => {
      set({ playing: false });
      songEnded.forEach((f) => f());
    },
    status: (s, message) => {
      set({ engineStatus: s });
      if (s === "ripristino") get().toast(`Audio interrotto (${message}): lo riavvio…`, "errore");
      else if (s === "pronto" && message) {
        // the "interrupted" warning is no longer true
        set({ toasts: get().toasts.filter((t) => t.kind !== "errore") });
        get().toast(message);
      } else if (s === "errore") get().toast(`Audio non disponibile: ${message}`, "errore");
    },
  });
  engineRef.current = engine;
  // handle for the end-to-end tests (Playwright)
  (window as unknown as { __isolaEngine?: AudioEngine }).__isolaEngine = engine;

  const pushGains = () => {
    const { tracks, engineIndex } = get();
    trackGains(tracks).forEach((g, i) => {
      if (i === CLICK_INDEX) {
        engine.setClickGain(g.left, g.right);
        return;
      }
      const e = engineIndex[i]!;
      if (e >= 0) engine.setTrackGain(e, g.left, g.right);
    });
  };
  const pushClicks = () => {
    const { grid, metronome } = get();
    engine.setClicks(grid ? clickEvents(grid, metronome.subdivision, metronome.accent) : null);
  };
  const pushSound = () => engine.setClickSounds(renderClick(get().metronome.sound, SAMPLE_RATE));
  engine.setClickSounds(renderClick(DEFAULT_METRONOME.sound, SAMPLE_RATE));
  /** Recomputes the beat grid (analysis or metronome mode changed). */
  const updateGrid = () => {
    const { analysis, metronome, duration, tracks } = get();
    const grid = analysis ? beatGrid(analysis, metronome.smart, duration) : null;
    set({
      grid,
      tracks: tracks.map((t, i) => (i === CLICK_INDEX ? { ...t, empty: !grid } : t)),
    });
    pushClicks();
    pushGains();
  };
  /** Applies what the analysis found; returns true when beats are there. */
  const applyAnalysis = (a: Analysis | null): boolean => {
    const beats = a?.beats && a.beats.times.length >= 2 ? a.beats : null;
    const songHz = songTuning(a?.key?.a4_hz);
    const { tuningHz, songTuningHz } = get();
    set({
      analysis: beats,
      chords: a?.chords?.segments.length ? a.chords.segments : null,
      lyrics: a?.lyrics ?? null,
      chordsInfo: chordsInfoOf(a?.chords),
      key: a?.key ?? null,
      songTuningHz: songHz,
      // a tuning left at "Originale" follows the newly measured A4
      tuningHz: tuningHz === songTuningHz ? songHz : tuningHz,
    });
    pushTempoPitch();
    updateGrid();
    return !!beats;
  };
  // beats and chords are computed only when the user asks (see startAnalysis)
  const loadAnalysis = async (id: string) => {
    const a = await api.analysis(id).catch(() => null);
    if (get().song?.id !== id) return;
    applyAnalysis(a);
  };
  /** Follows a backend job of the open song, then reloads its analysis. */
  const followJob = async (
    what: { beats: boolean; chords: boolean; lyrics?: boolean },
    start: (songId: string) => Promise<Job>,
    done: (a: Analysis | null) => string | null,
  ): Promise<void> => {
    const song = get().song;
    if (!song) return;
    const same = () => get().song?.id === song.id;
    set({ analysisJob: { state: "in_coda", progress: 0, step: "", ...what } });
    let failure: string | null = null;
    try {
      let job = await start(song.id);
      while (job.state === "in_coda" || job.state === "in_corso") {
        if (!same()) return;
        set({ analysisJob: { state: job.state, progress: job.progress, step: job.step, ...what } });
        await sleep(500);
        job = await api.job(job.id);
      }
      if (job.state !== "completato") failure = job.error ?? "analisi annullata";
    } catch (e) {
      failure = (e as Error).message;
    }
    if (!same()) return;
    // what succeeded is used even when a part failed
    const a = await api.analysis(song.id).catch(() => null);
    if (!same()) return;
    applyAnalysis(a);
    if (failure) {
      set({ analysisJob: { state: "errore", progress: 0, step: "", ...what } });
      get().toast(`Analisi non riuscita: ${failure}`, "errore");
      return;
    }
    set({ analysisJob: null });
    const message = done(a);
    if (message) get().toast(message);
  };
  const applyChords = (section: ChordAnalysis) => {
    set({
      chords: section.segments.length ? section.segments : null,
      chordsInfo: chordsInfoOf(section),
    });
  };
  const pushTempoPitch = () => {
    const { tempo, semitones, tuningHz, songTuningHz } = get();
    engine.setTempoPitch(tempo, totalSemitones(semitones, tuningHz, songTuningHz));
  };
  const pushLoop = () => {
    const { loop, loopOn } = get();
    if (loop && loopOn) {
      engine.setLoop(loop.start, loop.end);
      // the repeat starts from A when the playhead is outside the region
      const pos = engine.position();
      if (pos < loop.start || pos >= loop.end) engine.seek(loop.start);
    } else {
      engine.setLoop(0, 0);
    }
  };
  /** Where "back to the start" goes: point A when the loop is on, else the song start. */
  const startPoint = () => {
    const { loop, loopOn } = get();
    return loop && loopOn ? loop.start : 0;
  };
  /** Default region when the loop is switched on without one: DEFAULT_LOOP_SEC from the playhead. */
  const defaultLoop = (): LoopRegion | null => {
    const { duration } = get();
    const pos = engine.position();
    const start = pos >= duration - 1 ? Math.max(0, duration - DEFAULT_LOOP_SEC) : pos;
    return normalizeLoop(start, start + DEFAULT_LOOP_SEC, duration);
  };
  /** Writes the mixer of the open song now, if it changed since the last save. */
  const flushMixer = () => {
    if (mixerSave.timer) clearTimeout(mixerSave.timer);
    mixerSave.timer = null;
    const { song, tracks, master, playlistMode } = get();
    if (!song || song.id !== mixerSave.songId || playlistMode) return;
    const now = mixerOf(tracks, master);
    if (mixerSave.saved && sameMixer(now, mixerSave.saved)) return;
    mixerSave.saved = now;
    api.saveMixer(song.id, now).catch((e: Error) => {
      // e.g. the song was just deleted: nothing to keep
      bridge()?.log(`mixer non salvato per ${song.id}: ${e.message}`);
    });
  };
  const scheduleMixerSave = () => {
    if (mixerSave.timer) clearTimeout(mixerSave.timer);
    mixerSave.timer = setTimeout(flushMixer, MIXER_SAVE_MS);
  };
  // the last change is written even when the window closes right after it
  window.addEventListener("beforeunload", flushMixer);
  const updateTrack = (i: number, patch: Partial<TrackState>) => {
    set({ tracks: get().tracks.map((t, k) => (k === i ? { ...t, ...patch } : t)) });
    pushGains();
    scheduleMixerSave();
  };

  /** State of a song just opened: everything from the previous song is forgotten. */
  const songReset = () => ({
    pxPerSec: null,
    scrollSec: 0,
    tempo: 1,
    semitones: 0,
    tuningHz: SONG_TUNING_HZ,
    loop: null,
    loopOn: false,
    analysis: null,
    analysisJob: null,
    lyrics: null,
    chords: null,
    chordsInfo: chordsInfoOf(undefined),
    key: null,
    songTuningHz: SONG_TUNING_HZ,
    grid: null,
  });
  const songTracks = (song: SongMeta): TrackState[] =>
    freshTracks().map((t) => (t.id === "click" ? t : { ...t, empty: isEmptyStem(song, t.id) }));

  return {
    view: "home",
    playlistMode: false,
    song: null,
    peaks: null,
    tracks: freshTracks(),
    engineIndex: TRACKS.map(() => -1),
    master: UNITY_FADER,
    playing: false,
    duration: 0,
    loading: null,
    engineStatus: "spento",
    pxPerSec: null,
    scrollSec: 0,
    toasts: [],
    tempo: 1,
    semitones: 0,
    tuningHz: SONG_TUNING_HZ,
    loop: null,
    loopOn: false,
    analysis: null,
    analysisJob: null,
    chords: null,
    chordsInfo: chordsInfoOf(undefined),
    key: null,
    songTuningHz: SONG_TUNING_HZ,
    chordsPanel: false,
    chordView: { simplified: false, diagrams: true },
    chordImportOpen: false,
    lyrics: null,
    lyricsPanel: false,
    lyricsImportOpen: false,
    grid: null,
    metronome: DEFAULT_METRONOME,

    goHome: () => set({ view: "home" }),
    goEditor: () => {
      if (get().song && !get().playlistMode) set({ view: "editor" });
    },

    async openSong(id) {
      if (get().song?.id === id) {
        set({ view: "editor" });
        return;
      }
      flushMixer();
      engine.pause();
      set({ playing: false, loading: 0, view: "editor", playlistMode: false });
      try {
        const [song, peaks, project] = await Promise.all([
          api.song(id),
          api.peaks(id),
          api.project(id).catch(() => ({ mixer: null })),
        ]);
        const tracks = applyMixer(songTracks(song), project.mixer);
        const master = project.mixer?.master ?? UNITY_FADER;
        mixerSave.songId = id;
        mixerSave.saved = mixerOf(tracks, master);
        let n = 0;
        const engineIndex = tracks.map((t) =>
          t.id === "click" ? CLICK_TRACK : t.empty ? -1 : n++,
        );
        const toLoad = tracks.filter((t) => !t.empty && t.id !== "click").map((t) => t.id);
        set({
          song,
          peaks,
          tracks,
          master,
          engineIndex,
          duration: song.duration,
          ...songReset(),
        });
        pushTempoPitch();
        engine.setLoop(0, 0);
        engine.setClicks(null);
        const duration = await engine.load(id, toLoad, (p) => set({ loading: p }));
        meters.stems.fill(0);
        set({ duration, loading: null, engineStatus: "pronto" });
        pushGains();
        engine.setMaster(faderToGain(get().master));
        void loadAnalysis(id);
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        set({ loading: null, song: null, view: "home" });
        get().toast(`Impossibile aprire il brano: ${(e as Error).message}`, "errore");
      }
    },

    async startPrepared({ song, analysis, pcm }, { mixer, semitones, autoplay }) {
      // the tracks not downloaded (muted for the whole playlist) have no engine slot
      const tracks = applyMixer(songTracks(song), mixer, true);
      const engineIndex = tracks.map((t) =>
        t.id === "click" ? CLICK_TRACK : pcm.tracks.indexOf(t.id),
      );
      mixerSave.songId = null;
      set({
        song,
        peaks: null,
        tracks,
        engineIndex,
        master: mixer.master,
        duration: pcm.duration,
        ...songReset(),
        semitones: clampSemitones(semitones),
        playlistMode: true,
        view: get().playlistMode ? get().view : "palco",
        playing: false,
        loading: null,
      });
      pushTempoPitch();
      engine.setLoop(0, 0);
      engine.setClicks(null);
      const duration = await engine.swap(pcm);
      meters.stems.fill(0);
      set({ duration, engineStatus: "pronto" });
      pushGains();
      engine.setMaster(faderToGain(mixer.master));
      applyAnalysis(analysis);
      if (autoplay) get().togglePlay();
    },

    closeSong() {
      flushMixer();
      mixerSave.songId = null;
      engine.pause();
      set({ song: null, peaks: null, playing: false, view: "home", playlistMode: false });
    },

    togglePlay() {
      if (!get().song || get().loading !== null) return;
      if (engine.playing) {
        engine.pause();
        set({ playing: false });
      } else {
        const { metronome, grid, tracks } = get();
        if (metronome.countIn && grid) {
          // the count uses the metronome volume even when the metronome track is off
          const gain = faderToGain(tracks[CLICK_INDEX]!.fader);
          void engine.play({ ...countInAt(grid, engine.position()), gain });
        } else void engine.play();
        set({ playing: true });
      }
    },
    stop() {
      const t = startPoint();
      engine.pause();
      engine.seek(t);
      // with the loop the view stays where it is: A is usually already in sight
      set(t === 0 ? { playing: false, scrollSec: 0 } : { playing: false });
    },
    toStart: () => engine.seek(startPoint()),
    seek: (s) => engine.seek(s),
    skip: (d) => engine.seek(engine.position() + d),

    setFader: (i, v) => updateTrack(i, { fader: Math.max(0, Math.min(1, v)) }),
    setPan: (i, v) => updateTrack(i, { pan: Math.max(-1, Math.min(1, v)) }),
    toggleMute: (i) => updateTrack(i, { muted: !get().tracks[i]!.muted }),
    toggleSolo: (i) => updateTrack(i, { solo: !get().tracks[i]!.solo }),
    resetMixer() {
      const now = get().tracks;
      set({ tracks: freshTracks().map((t, i) => ({ ...t, empty: now[i]!.empty })) });
      pushGains();
      scheduleMixerSave();
    },
    restartAudio() {
      void engine.recover("riavvio richiesto", true);
    },
    setMaster(v) {
      const m = Math.max(0, Math.min(1, v));
      set({ master: m });
      engine.setMaster(faderToGain(m));
      scheduleMixerSave();
    },

    setTempo(rate) {
      set({ tempo: clampTempo(rate) });
      pushTempoPitch();
    },
    setSemitones(n) {
      set({ semitones: clampSemitones(n) });
      pushTempoPitch();
    },
    setTuning(hz) {
      set({ tuningHz: clampTuning(hz) });
      pushTempoPitch();
    },
    resetTempoPitch() {
      set({ tempo: 1, semitones: 0, tuningHz: get().songTuningHz });
      pushTempoPitch();
    },

    setLoop(region, on) {
      const loop = region ? normalizeLoop(region.start, region.end, get().duration) : null;
      set({ loop, loopOn: loop ? (on ?? get().loopOn) : false });
      pushLoop();
    },
    toggleLoop() {
      if (!get().song) return;
      const loop = get().loop ?? defaultLoop();
      set({ loop, loopOn: loop ? !get().loopOn : false });
      pushLoop();
    },
    setLoopPoint(which) {
      const { loop, duration } = get();
      const pos = engine.position();
      let next: LoopRegion | null;
      if (which === "a")
        next = normalizeLoop(
          pos,
          loop && loop.end > pos ? loop.end : pos + DEFAULT_LOOP_SEC,
          duration,
        );
      else
        next = normalizeLoop(
          loop && loop.start < pos ? loop.start : Math.max(0, pos - DEFAULT_LOOP_SEC),
          pos,
          duration,
        );
      if (!next) return;
      set({ loop: next, loopOn: true });
      pushLoop();
    },

    setMetronome(patch) {
      const before = get().metronome;
      const metronome = { ...before, ...patch };
      set({ metronome });
      if (metronome.smart !== before.smart) updateGrid();
      else if (metronome.subdivision !== before.subdivision || metronome.accent !== before.accent)
        pushClicks();
      if (metronome.sound !== before.sound) pushSound();
    },
    toggleMetronome() {
      const { grid, analysisJob } = get();
      if (!get().song) return;
      if (!grid) {
        get().toast(
          analysisJob && analysisJob.state !== "errore"
            ? "Il metronomo sarà pronto appena finisce l'analisi delle battute"
            : "Per il metronomo servono le battute: premi «Analizza il brano» sopra le tracce",
        );
        return;
      }
      get().toggleMute(CLICK_INDEX);
    },
    startAnalysis(opts = {}) {
      const { beats = true, chords = true, method } = opts;
      return followJob(
        { beats, chords },
        (id) => api.analyze(id, { beats, chords, method }),
        (a) => {
          const parts: string[] = [];
          if (beats && a?.beats) parts.push(`battute pronte (${Math.round(a.beats.bpm)} bpm)`);
          if (chords && a?.chords) parts.push(`accordi pronti`);
          if (a?.key) parts.push(`tonalità ${keyName(a.key)}`);
          if (beats && !a?.beats) return "Nessun battito trovato in questo brano";
          return parts.length ? `${parts.join(", ")}`.replace(/^./, (c) => c.toUpperCase()) : null;
        },
      );
    },
    importChordsText(text) {
      return followJob(
        { beats: false, chords: true },
        (id) => api.chordsFromText(id, text),
        (a) => {
          const k = a?.key ? `, tonalità ${keyName(a.key)}` : "";
          const shift = a?.chords?.sheet_shift ?? 0;
          if (!shift) return `Accordi dal testo sistemati sul brano${k}`;
          return (
            `Accordi dal testo sistemati sul brano${k}. Il testo era ${shiftWords(-shift)} ` +
            `rispetto alla musica (chitarra accordata più bassa o capotasto): metti ` +
            `${-shift > 0 ? "+" : ""}${-shift} semitoni nel pannello Tempo per vedere le posizioni del testo`
          );
        },
      );
    },
    importChordsLab(text) {
      return followJob(
        { beats: false, chords: true },
        (id) => api.chordsFromLab(id, text),
        () => "Accordi importati dal file",
      );
    },
    async saveChords(segments) {
      const song = get().song;
      if (!song) return;
      const before = get().chords;
      set({ chords: segments }); // shown at once; the backend writes the labels
      try {
        const section = await api.saveChords(song.id, segments);
        if (get().song?.id === song.id) applyChords(section);
      } catch (e) {
        set({ chords: before });
        get().toast(`Correzione non salvata: ${(e as Error).message}`, "errore");
      }
    },
    async restoreChords() {
      const song = get().song;
      if (!song) return;
      try {
        const section = await api.restoreChords(song.id);
        if (get().song?.id === song.id) applyChords(section);
        get().toast("Ripristinati gli accordi riconosciuti");
      } catch (e) {
        get().toast(`Ripristino non riuscito: ${(e as Error).message}`, "errore");
      }
    },
    // one panel at a time above the dock (they share the same place)
    toggleChordsPanel: () => set({ chordsPanel: !get().chordsPanel, lyricsPanel: false }),
    toggleLyricsPanel: () => set({ lyricsPanel: !get().lyricsPanel, chordsPanel: false }),
    setLyricsImportOpen: (lyricsImportOpen) => set({ lyricsImportOpen }),
    findLyrics(opts = {}) {
      const { artist, title, voice = false } = opts;
      return followJob(
        { beats: false, chords: false, lyrics: true },
        (id) => api.findLyrics(id, { artist, title, use_lrclib: !voice }),
        (a) => lyricsMessage(a?.lyrics),
      );
    },
    importLyrics(text) {
      return followJob(
        { beats: false, chords: false, lyrics: true },
        (id) => api.lyricsFromText(id, text),
        (a) => lyricsMessage(a?.lyrics),
      );
    },
    setLyricsOffset(offset) {
      const { song, lyrics } = get();
      if (!song || !lyrics) return;
      set({ lyrics: { ...lyrics, offset: clampOffset(offset) } });
      if (offsetTimer) clearTimeout(offsetTimer);
      offsetTimer = setTimeout(() => {
        const now = get().lyrics;
        if (get().song?.id !== song.id || !now) return;
        api.lyricsOffset(song.id, now.offset).catch((e: Error) => {
          get().toast(`Spostamento del testo non salvato: ${e.message}`, "errore");
        });
      }, 400);
    },
    async editSongMeta(meta) {
      const song = get().song;
      if (!song) return;
      try {
        const updated = await api.editSong(song.id, meta);
        if (get().song?.id === song.id) set({ song: updated });
      } catch (e) {
        get().toast(`Titolo e artista non salvati: ${(e as Error).message}`, "errore");
      }
    },
    setChordView: (patch) => set({ chordView: { ...get().chordView, ...patch } }),
    setChordImportOpen: (chordImportOpen) => set({ chordImportOpen }),

    setZoom(pxPerSec, anchorSec, anchorX) {
      if (pxPerSec === null) {
        set({ pxPerSec: null, scrollSec: 0 });
        return;
      }
      const z = Math.max(2, Math.min(800, pxPerSec));
      let scroll = get().scrollSec;
      if (anchorSec !== undefined && anchorX !== undefined) scroll = anchorSec - anchorX / z;
      set({ pxPerSec: z, scrollSec: Math.max(0, scroll) });
    },
    setScroll: (sec) => set({ scrollSec: Math.max(0, sec) }),

    toast(text, kind = "info") {
      const id = ++toastId;
      set({ toasts: [...get().toasts, { id, kind, text }] });
      setTimeout(() => get().dismiss(id), kind === "errore" ? 8000 : 4000);
    },
    dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  };
});

/**
 * What to show about the analysis of beats or chords while a job runs (null: not running
 * for that part).
 */
export function jobNote(
  job: AnalysisJob | null,
  part: "beats" | "chords" | "lyrics",
): string | null {
  if (!job || !job[part]) return null;
  if (job.state === "errore") return "Analisi non riuscita";
  if (job.state === "in_coda") return "Analisi in coda…";
  // first use of a model: the backend says it is downloading it, with its own percentage
  if (job.step.startsWith("Scarico il modello")) return job.step;
  const pct = `${Math.round(job.progress * 100)}%`;
  if (part === "beats") return `Analisi delle battute… ${pct}`;
  if (part === "lyrics")
    return job.progress < 0.05 ? "Cerco il testo su LRCLIB…" : `Ascolto la voce… ${pct}`;
  return `Riconoscimento degli accordi… ${pct}`;
}
