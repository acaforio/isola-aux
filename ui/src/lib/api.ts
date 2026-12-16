// Client for the local Python backend (FastAPI on 127.0.0.1).
import type { ChordAnalysis, ChordSegment } from "./chords";
import type { ExportRequest } from "./export";
import type { LyricsSection } from "./lyrics";
import type { PlayerSettings } from "./playlist";
import type { Analysis } from "./metronome";
import type { StemId, TrackId } from "./stems";

export interface SongMeta {
  id: string;
  title: string;
  artist: string;
  duration: number;
  created: string;
  status: string;
  stems: StemId[];
  stem_levels_db?: Partial<Record<StemId, number>>;
  has_cover: boolean;
  /** Average BPM (after the beat analysis). */
  bpm?: number;
  /** Key label, e.g. "Ebm" (after the chord analysis). */
  key?: string;
  source?: { type: string; url?: string; path?: string };
}

export interface Job {
  id: string;
  source: string;
  /** "importa": new song (whole chain); "analisi": beats, chords or lyrics of a song in the
   * library; "rigenera": a song started again from its original audio; "esporta": files
   * rendered from a song or a playlist (`output`: the file or folder written); "modelli":
   * every missing AI model downloaded. */
  kind: "importa" | "analisi" | "rigenera" | "esporta" | "modelli";
  state: "in_coda" | "in_corso" | "completato" | "errore" | "annullato";
  step: string;
  progress: number;
  song_id: string | null;
  error: string | null;
  output?: string | null;
}

export type ModelKey = "separazione" | "battute" | "testi";

/** An AI model downloaded at the first start (or when first needed). */
export interface ModelInfo {
  key: ModelKey;
  label: string;
  size: number;
  present: boolean;
}

export interface ModelsStatus {
  models: ModelInfo[];
  missing_bytes: number;
  free_bytes: number;
  /** The download job, while queued or running. */
  job: Job | null;
}

/** A user group of songs; a song can be in several, a new song is in none. */
export interface Playlist {
  id: string;
  name: string;
  created: string;
  songs: string[];
  /** Settings of the playlist playback, once saved. */
  player?: PlayerSettings;
}

export interface TrackMix {
  fader: number;
  pan: number;
  muted: boolean;
  solo: boolean;
}

/** The mixer as saved in the song's project.json. */
export interface MixerSettings {
  master: number;
  tracks: Partial<Record<TrackId, TrackMix>>;
}

export interface Peaks {
  rate: number;
  duration: number;
  tracks: Record<string, number[]>;
}

export interface PcmTrack {
  data: Int16Array;
  frames: number;
  sampleRate: number;
}

/** Folders of the installed version (app/paths.ts). */
export interface Folders {
  library: string;
  exports: string;
  work: string;
  logs: string;
}
export type FolderKey = keyof Folders;

export interface FolderCheck {
  ok: boolean;
  error: string | null;
  freeBytes: number | null;
  songs: number;
}

export interface FoldersProgress {
  phase: string;
  done: number;
  total: number;
}

export interface AppConfig {
  backendUrl: string;
  backendError: string | null;
  version: string;
  mode: "dev" | "portable" | "installed";
  /** Installed version on first start: the folder wizard runs before anything else. */
  needsSetup: boolean;
  folders: Folders;
  /** Proposed folders (installed version only). */
  defaults: Folders | null;
}

interface IsolaBridge {
  getConfig(): Promise<AppConfig>;
  checkFolder(dir: string): Promise<FolderCheck>;
  applyFolders(
    folders: Folders,
    action: "move" | "use",
  ): Promise<{ ok: boolean; error: string | null }>;
  onFoldersProgress(cb: (p: FoldersProgress) => void): () => void;
  pickFile(): Promise<string | null>;
  pathForFile(file: File): string;
  /** Folder chooser starting from `start`; null when cancelled. */
  pickFolder(start: string): Promise<string | null>;
  /** Opens an exported folder, or shows a file in its folder (Explorer). */
  showPath(target: string): Promise<boolean>;
  /** Prints the page to `folder/name.pdf` (a free name); returns the file written. */
  savePdf(html: string, folder: string, name: string): Promise<string>;
  /** Appends a line to logs/app.log (diagnostics). */
  log(msg: string): void;
  /** Opens the author's page (a fixed address) in the browser. */
  openAuthorPage(): Promise<void>;
}

declare global {
  interface Window {
    isola?: IsolaBridge;
  }
}

let base = "http://127.0.0.1:8766";
let version = "dev";
let config: AppConfig | null = null;

/** The app configuration read at start (null in a plain browser). */
export function appConfig(): AppConfig | null {
  return config;
}

/** The app version (package.json, the same as Electron's app.getVersion()). */
export function appVersion(): string {
  return version;
}

export function bridge(): IsolaBridge | undefined {
  return window.isola;
}

export async function connect(): Promise<{ version: string; needsSetup: boolean }> {
  const b = bridge();
  if (b) {
    const cfg = await b.getConfig();
    config = cfg;
    version = cfg.version;
    if (cfg.needsSetup) return { version, needsSetup: true };
    if (cfg.backendError) throw new Error(cfg.backendError);
    base = cfg.backendUrl;
    return { version, needsSetup: false };
  }
  // plain browser (dev without Electron): wait for a manually started backend
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return { version: "dev", needsSetup: false };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("Backend non raggiungibile");
}

/** A JSON request to the backend (used also by extensions). Throws the backend's message. */
export async function backendJson<T>(path: string, init?: RequestInit): Promise<T> {
  return json<T>(path, init);
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(base + path, init);
  if (!r.ok) {
    let detail = r.statusText;
    try {
      detail = ((await r.json()) as { detail?: string }).detail ?? detail;
    } catch {
      /* keep status text */
    }
    throw new Error(detail);
  }
  return (await r.json()) as T;
}

export const api = {
  /** Which AI models are on disk, and the download job if one is running. */
  models: () => json<ModelsStatus>("/api/models"),
  /** Downloads every missing model in one job (returns the running one if any). */
  downloadModels: () => json<Job>("/api/models/download", { method: "POST" }),
  songs: () => json<SongMeta[]>("/api/songs"),
  song: (id: string) => json<SongMeta>(`/api/songs/${encodeURIComponent(id)}`),
  /** Title and artist written by the user (used for the lyrics search). */
  editSong: (id: string, meta: { title?: string; artist?: string }) =>
    json<SongMeta>(`/api/songs/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(meta),
    }),
  /** Lyrics search in the background: LRCLIB, else the voice (`use_lrclib: false`: voice). */
  findLyrics: (id: string, req: { artist?: string; title?: string; use_lrclib?: boolean }) =>
    json<Job>(`/api/songs/${encodeURIComponent(id)}/lyrics/find`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    }),
  /** Lyrics pasted by the user (plain text or LRC). */
  lyricsFromText: (id: string, text: string) =>
    json<Job>(`/api/songs/${encodeURIComponent(id)}/lyrics/text`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }),
  lyricsOffset: (id: string, offset: number) =>
    json<LyricsSection>(`/api/songs/${encodeURIComponent(id)}/lyrics/offset`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ offset }),
    }),
  /** Deletes the song with its whole folder (its jobs are cancelled first). */
  deleteSong: (id: string) =>
    json<{ ok: boolean }>(`/api/songs/${encodeURIComponent(id)}`, { method: "DELETE" }),
  /** Starts the song again from its original: stems, then (if asked) analysis and lyrics. */
  regenerateSong: (id: string, opts: { analysis: boolean; lyrics: boolean }) =>
    json<Job>(`/api/songs/${encodeURIComponent(id)}/regenerate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opts),
    }),
  project: (id: string) =>
    json<{ mixer: MixerSettings | null }>(`/api/songs/${encodeURIComponent(id)}/project`),
  saveMixer: (id: string, mixer: MixerSettings) =>
    json<unknown>(`/api/songs/${encodeURIComponent(id)}/project/mixer`, {
      method: "PUT",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(mixer),
    }),
  playlists: async () => (await json<{ playlists: Playlist[] }>("/api/library")).playlists,
  createPlaylist: (name: string) =>
    json<Playlist>("/api/playlists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }),
  renamePlaylist: (id: string, name: string) =>
    json<Playlist>(`/api/playlists/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }),
  deletePlaylist: (id: string) =>
    json<{ ok: boolean }>(`/api/playlists/${encodeURIComponent(id)}`, { method: "DELETE" }),
  savePlayer: (playlistId: string, settings: PlayerSettings) =>
    json<Playlist>(`/api/playlists/${encodeURIComponent(playlistId)}/player`, {
      method: "PUT",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    }),
  /** Puts the song in the playlist (`member`) or takes it out. */
  setInPlaylist: (playlistId: string, songId: string, member: boolean) =>
    json<Playlist>(
      `/api/playlists/${encodeURIComponent(playlistId)}/songs/${encodeURIComponent(songId)}`,
      { method: member ? "PUT" : "DELETE" },
    ),
  peaks: (id: string) => json<Peaks>(`/api/songs/${encodeURIComponent(id)}/files/peaks.json`),
  coverUrl: (id: string) => `${base}/api/songs/${encodeURIComponent(id)}/files/cover.jpg`,
  importSource: (source: string) =>
    json<Job>("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source }),
    }),
  /** The default export folder (backend paths module). */
  exportDefaults: () => json<{ folder: string }>("/api/export/defaults"),
  /** Renders and encodes in the background (job "esporta"). */
  startExport: (req: ExportRequest) =>
    json<Job>("/api/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    }),
  cancelJob: (id: string) => json<{ ok: boolean }>(`/api/jobs/${id}/cancel`, { method: "POST" }),
  jobs: () => json<Job[]>("/api/jobs"),
  job: (id: string) => json<Job>(`/api/jobs/${id}`),
  /** Analysis of the song (beats, chords, key), or null when it has not been computed yet. */
  async analysis(id: string): Promise<Analysis | null> {
    const r = await fetch(`${base}/api/songs/${encodeURIComponent(id)}/analysis`);
    if (r.status === 204) return null; // not analysed yet
    if (!r.ok) throw new Error(r.statusText);
    return (await r.json()) as Analysis;
  },
  /** Starts (or joins) the background analysis of a song: beats and/or chords. */
  analyze: (
    id: string,
    opts: { beats?: boolean; chords?: boolean; method?: string; missingOnly?: boolean } = {},
  ) => {
    const q = new URLSearchParams({
      beats: String(opts.beats ?? true),
      chords: String(opts.chords ?? true),
      missing_only: String(opts.missingOnly ?? false),
    });
    if (opts.method) q.set("method", opts.method);
    return json<Job>(`/api/songs/${encodeURIComponent(id)}/analyze?${q}`, { method: "POST" });
  },
  /** Chord symbols found in a pasted song sheet (preview). */
  parseChords: (text: string) =>
    json<{ chords: string[] }>("/api/chords/parse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }),
  chordsFromText: (id: string, text: string) =>
    json<Job>(`/api/songs/${encodeURIComponent(id)}/chords/text`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }),
  chordsFromLab: (id: string, text: string) =>
    json<Job>(`/api/songs/${encodeURIComponent(id)}/chords/lab`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }),
  saveChords: (id: string, segments: ChordSegment[]) =>
    json<ChordAnalysis>(`/api/songs/${encodeURIComponent(id)}/chords`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        segments: segments.map(({ start, end, root, quality, bass }) => ({
          start,
          end,
          root,
          quality,
          bass: bass ?? null,
        })),
      }),
    }),
  restoreChords: (id: string) =>
    json<ChordAnalysis>(`/api/songs/${encodeURIComponent(id)}/chords/edits`, {
      method: "DELETE",
    }),

  /** Raw planar int16 PCM, handed over to the audio engine without extra copies. */
  async pcm(id: string, track: string, signal?: AbortSignal): Promise<PcmTrack> {
    const r = await fetch(`${base}/api/songs/${encodeURIComponent(id)}/pcm/${track}`, { signal });
    if (!r.ok) throw new Error(`traccia ${track} non disponibile`);
    const buf = await r.arrayBuffer();
    return {
      data: new Int16Array(buf),
      frames: Number(r.headers.get("X-Frames")),
      sampleRate: Number(r.headers.get("X-Sample-Rate")),
    };
  },

  /** Live job list (Server-Sent Events). Returns a function that closes the stream. */
  watchJobs(onJobs: (jobs: Job[]) => void): () => void {
    const es = new EventSource(`${base}/api/events`);
    es.onmessage = (e) => onJobs(JSON.parse(e.data as string) as Job[]);
    return () => es.close();
  },
};
