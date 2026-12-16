// Export (Phase 9): the "Esporta" dialog (as in "schermata export.JPG") for the open song, a
// song of the library or a whole playlist (with a double confirmation), and the panel with
// the running exports. Audio is rendered by the backend (job "esporta"); the chord grid is
// printed to PDF by Electron.
import { CircleAlert, FolderOpen, LoaderCircle, Music, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { create } from "zustand";
import { api, bridge, type Job, type Playlist, type SongMeta } from "../lib/api";
import {
  barTiles,
  chordName,
  keyName,
  simplifyAll,
  transpose,
  type Chord,
  type ChordSegment,
  type KeyInfo,
} from "../lib/chords";
import { chordSheetHtml, sheetBars, usedChords, type SheetSong } from "../lib/chordsheet";
import {
  DEFAULT_OPTIONS,
  EXPORT_FORMATS,
  EXPORT_MODES,
  SAMPLE_RATES,
  actionLabel,
  exportSeconds,
  exportSong,
  isSilent,
  savedSource,
  type ExportOptions,
  type ExportRequest,
  type SongSource,
} from "../lib/export";
import { formatTime } from "../lib/format";
import { loadGuitarDb, voicings } from "../lib/guitar";
import { regenerating } from "../lib/library";
import { beatGrid, type Analysis, type BeatGrid } from "../lib/metronome";
import { withDefaults } from "../lib/playlist";
import { CLICK_INDEX } from "../lib/stems";
import { formatSemitones, tempoMarking } from "../lib/tempo";
import { useLibrary } from "../store/library";
import { usePlayer } from "../store/player";
import { Diagram } from "./ChordDiagram";
import { Buttons, Modal } from "./LibraryDialogs";

export type ExportTarget =
  { kind: "song"; song: SongMeta } | { kind: "playlist"; playlist: Playlist };

export const useExportDialog = create<{
  target: ExportTarget | null;
  /** PDFs made here (no backend job): shown with the exports, "Apri cartella". */
  done: Job[];
  open(t: ExportTarget | null): void;
  addDone(name: string, output: string): void;
}>((set, get) => ({
  target: null,
  done: [],
  open: (target) => set({ target }),
  addDone: (name, output) =>
    set({
      done: [
        ...get().done,
        {
          id: `pdf-${Date.now()}`,
          source: name,
          kind: "esporta",
          state: "completato",
          step: "",
          progress: 1,
          song_id: null,
          error: null,
          output,
        },
      ],
    }),
}));

// ---------------------------------------------------------------- remembered choices
const OPTIONS_KEY = "isola.export.options";
/** Export folder chosen by the user (forgotten when the default export folder changes). */
export const FOLDER_KEY = "isola.export.folder";

function loadOptions(): ExportOptions {
  try {
    const saved = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? "{}") as Partial<ExportOptions>;
    return { ...DEFAULT_OPTIONS, ...saved };
  } catch {
    return DEFAULT_OPTIONS;
  }
}

/** The song open in the editor (null when it is another one): what is heard now, kept up
 * to date while the dialog is open (e.g. the beats arriving just after opening the song). */
function useLiveSource(songId: string | null): SongSource | null {
  const song = usePlayer((s) => s.song);
  const playlistMode = usePlayer((s) => s.playlistMode);
  const tracks = usePlayer((s) => s.tracks);
  const master = usePlayer((s) => s.master);
  const tempo = usePlayer((s) => s.tempo);
  const semitones = usePlayer((s) => s.semitones);
  const tuningHz = usePlayer((s) => s.tuningHz);
  const songTuningHz = usePlayer((s) => s.songTuningHz);
  const grid = usePlayer((s) => s.grid);
  const metronome = usePlayer((s) => s.metronome);
  const loop = usePlayer((s) => s.loop);
  return useMemo(
    () =>
      song && !playlistMode && song.id === songId
        ? { song, tracks, master, tempo, semitones, tuningHz, songTuningHz, grid, metronome, loop }
        : null,
    [
      songId,
      song,
      playlistMode,
      tracks,
      master,
      tempo,
      semitones,
      tuningHz,
      songTuningHz,
      grid,
      metronome,
      loop,
    ],
  );
}

// ---------------------------------------------------------------- chord grid (PDF)
interface ChordSource {
  song: SongMeta;
  chords: ChordSegment[] | null;
  key: KeyInfo | null;
  grid: BeatGrid | null;
  semitones: number;
  tempo: number;
  simplified: boolean;
}

function chordSourceOf(song: SongMeta, analysis: Analysis | null, semitones: number): ChordSource {
  return {
    song,
    chords: analysis?.chords?.segments ?? null,
    key: analysis?.key ?? null,
    grid: analysis?.beats ? beatGrid(analysis.beats, true, song.duration) : null,
    semitones,
    tempo: 1,
    simplified: usePlayer.getState().chordView.simplified,
  };
}

async function sheetSong(c: ChordSource): Promise<SheetSong> {
  const segs = c.chords && c.simplified ? simplifyAll(c.chords) : (c.chords ?? []);
  const heard = new Map<string, Chord>();
  const name = (s: ChordSegment) => {
    const n = chordName(s, c.key, c.semitones, c.simplified);
    if (!heard.has(n)) heard.set(n, transpose(s, c.semitones));
    return n;
  };
  const bars = sheetBars(barTiles(c.grid, segs, c.song.duration), name);
  const db = bars.length ? await loadGuitarDb() : null;
  const diagrams = db
    ? usedChords(bars).flatMap((n) => {
        const shape = voicings(db, heard.get(n)!).shapes[0];
        return shape
          ? [{ name: n, svg: renderToStaticMarkup(<Diagram v={shape} size={0.9} />) }]
          : [];
      })
    : [];
  const info: string[] = [];
  if (c.key) info.push(`Tonalità ${keyName(c.key, c.semitones)}`);
  if (c.grid) {
    const bpm = Math.round(c.grid.bpm * c.tempo);
    info.push(`${bpm} bpm (${tempoMarking(bpm)})`, `${c.grid.beatsPerBar}/4`);
  }
  if (c.semitones) info.push(`trasposto ${formatSemitones(c.semitones)}`);
  if (c.tempo !== 1) info.push(`tempo ${Math.round(c.tempo * 100)}%`);
  if (c.simplified) info.push("accordi semplificati");
  return {
    title: c.song.title,
    artist: c.song.artist,
    info,
    bars,
    noBeats: !c.grid,
    diagrams,
  };
}

// ---------------------------------------------------------------- small controls
function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  testId,
}: {
  value: T;
  options: Array<{ id: T; label: string; disabled?: boolean; title?: string }>;
  onChange(v: T): void;
  testId?: string;
}) {
  return (
    <div className="flex rounded-xl bg-sea-950/60 p-1 ring-1 ring-white/6" data-testid={testId}>
      {options.map((o) => (
        <button
          key={String(o.id)}
          type="button"
          disabled={o.disabled}
          title={o.title}
          aria-pressed={o.id === value}
          onClick={() => onChange(o.id)}
          className={`flex-1 rounded-lg px-2 py-2 text-[12.5px] font-medium whitespace-nowrap transition-all disabled:opacity-30 ${
            o.id === value
              ? "bg-sea-600 text-fog-100 shadow-[0_2px_10px_rgba(0,0,0,0.3)]"
              : "text-fog-400 hover:text-fog-100"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Switch({
  on,
  onChange,
  label,
  hint,
  disabled,
  testId,
}: {
  on: boolean;
  onChange(v: boolean): void;
  label: string;
  hint?: string;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <label
      className={`flex items-center justify-between gap-4 text-[13px] ${disabled ? "opacity-40" : "cursor-pointer"}`}
      title={hint}
    >
      <span className="text-fog-200">
        {label}
        {hint && disabled && <span className="ml-2 text-[11.5px] text-fog-500">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on && !disabled}
        aria-label={label}
        disabled={disabled}
        data-testid={testId}
        onClick={() => onChange(!on)}
        className={`relative h-[22px] w-10 shrink-0 rounded-full transition-colors ${
          on && !disabled ? "bg-lagoon" : "bg-sea-600"
        }`}
      >
        <span
          className={`absolute top-[3px] h-4 w-4 rounded-full bg-fog-100 shadow transition-all ${
            on && !disabled ? "left-[21px]" : "left-[3px]"
          }`}
        />
      </button>
    </label>
  );
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex flex-col gap-2">
    <span className="text-[12px] font-medium text-fog-400">{label}</span>
    {children}
  </div>
);

// ---------------------------------------------------------------- dialog
interface Prepared {
  /** Songs that will be exported (ready), with what they need. */
  songs: Array<{ song: SongMeta; analysis: Analysis | null; source: SongSource }>;
  /** Songs of the playlist left out (not ready, being regenerated, missing). */
  skipped: number;
}

export function ExportDialog() {
  const { target, open } = useExportDialog();
  if (!target) return null;
  return (
    <ExportDialogBody
      key={target.kind === "song" ? target.song.id : target.playlist.id}
      target={target}
      close={() => open(null)}
    />
  );
}

function ExportDialogBody({ target, close }: { target: ExportTarget; close(): void }) {
  const toast = usePlayer((s) => s.toast);
  const { songs: library, jobs } = useLibrary();
  const isPlaylist = target.kind === "playlist";
  const live = useLiveSource(target.kind === "song" ? target.song.id : null);
  const isLive = !!live;
  const loopOn = usePlayer((s) => s.loopOn);
  const [opts, setOpts] = useState<ExportOptions>(() => {
    const o = loadOptions();
    // the metronome follows what is heard now; with the loop on, only the loop is
    // exported (as it is heard), but the whole song stays one click away
    const clickOn = live ? !live.tracks[CLICK_INDEX]!.muted : false;
    return {
      ...o,
      metronome: live ? clickOn : o.metronome,
      onlyLoop: !!live?.loop && loopOn,
    };
  });
  const [folder, setFolder] = useState<string>(localStorage.getItem(FOLDER_KEY) ?? "");
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [step, setStep] = useState<"opzioni" | "riepilogo" | "conferma">("opzioni");
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<ExportOptions>) => setOpts((o) => ({ ...o, ...patch }));

  useEffect(() => {
    if (folder) return;
    api
      .exportDefaults()
      .then((d) => setFolder(d.folder))
      .catch(() => undefined);
  }, [folder]);

  // what to export: analysis and saved mixers of the songs
  useEffect(() => {
    let alive = true;
    const run = async () => {
      if (target.kind === "song") {
        const analysis = await api.analysis(target.song.id).catch(() => null);
        // the open song uses what is heard now (`live`, below) instead
        const source = savedSource(
          target.song,
          analysis,
          (await api.project(target.song.id).catch(() => null))?.mixer ?? null,
        );
        return { songs: [{ song: target.song, analysis, source }], skipped: 0 };
      }
      const settings = withDefaults(target.playlist.player);
      const ids = target.playlist.songs;
      const ready = ids
        .map((id) => library.find((s) => s.id === id))
        .filter((s): s is SongMeta => !!s && s.status === "pronto" && !regenerating(s.id, jobs));
      const songs = await Promise.all(
        ready.map(async (song) => {
          const analysis = await api.analysis(song.id).catch(() => null);
          const own =
            opts.mixer === "brano"
              ? ((await api.project(song.id).catch(() => null))?.mixer ?? null)
              : null;
          const mixer = opts.mixer === "playlist" ? settings.mixer : own;
          return { song, analysis, source: savedSource(song, analysis, mixer, settings.semitones) };
        }),
      );
      return { songs, skipped: ids.length - ready.length };
    };
    setPrepared(null);
    run()
      .then((p) => alive && setPrepared(p))
      .catch((e: Error) => alive && toast(`Export non disponibile: ${e.message}`, "errore"));
    return () => {
      alive = false;
    };
    // the library and jobs are read once: the list must not change under the user
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, opts.mixer, isLive]);

  const sources = live && prepared ? [live] : (prepared?.songs.map((p) => p.source) ?? []);
  const hasBeats = sources.some((s) => !!s.grid);
  const hasChords =
    prepared?.songs.some((p) =>
      live ? !!usePlayer.getState().chords?.length : !!p.analysis?.chords?.segments.length,
    ) ?? false;
  const loop = live?.loop ?? null;
  const requests = sources.map((s) => exportSong(s, opts));
  const silent = opts.mode !== "accordi" && requests.length > 0 && requests.every(isSilent);
  const totalSec = requests.reduce((t, r, i) => t + exportSeconds(r, sources[i]!.song.duration), 0);
  const songCount = prepared?.songs.length ?? 0;
  const title = isPlaylist ? `Esporta «${target.playlist.name}»` : "Esporta";

  const pickFolder = async () => {
    const chosen = await bridge()?.pickFolder(folder);
    if (chosen) {
      setFolder(chosen);
      localStorage.setItem(FOLDER_KEY, chosen);
    }
  };

  const start = async () => {
    if (!prepared || !songCount) return;
    setBusy(true);
    localStorage.setItem(OPTIONS_KEY, JSON.stringify({ ...opts, onlyLoop: false }));
    try {
      if (opts.mode === "accordi") {
        const p = usePlayer.getState();
        const sheets = await Promise.all(
          prepared.songs.map((s) =>
            sheetSong(
              live
                ? {
                    song: s.song,
                    chords: p.chords,
                    key: p.key,
                    grid: p.grid,
                    semitones: p.semitones,
                    tempo: p.tempo,
                    simplified: p.chordView.simplified,
                  }
                : chordSourceOf(s.song, s.analysis, s.source.semitones),
            ),
          ),
        );
        const name = isPlaylist
          ? `${target.playlist.name} - accordi`
          : `${target.song.artist ? `${target.song.artist} - ` : ""}${target.song.title} - accordi`;
        const b = bridge();
        if (!b) throw new Error("il PDF si crea solo nell'app");
        const file = await b.savePdf(chordSheetHtml(name, sheets), folder, name);
        useExportDialog.getState().addDone(`${name}.pdf`, file);
        toast("PDF degli accordi salvato");
      } else {
        const req: ExportRequest = {
          songs: requests.filter((r) => !isSilent(r)),
          folder,
          mode: opts.mode,
          format: opts.format,
          sample_rate: opts.sampleRate,
          playlist: isPlaylist ? target.playlist.name : null,
        };
        const job = await api.startExport(req);
        useLibrary.setState({
          jobs: [...useLibrary.getState().jobs.filter((j) => j.id !== job.id), job],
        });
        toast(isPlaylist ? `Export di ${req.songs.length} brani avviato` : "Export avviato");
      }
      close();
    } catch (e) {
      toast(`Export non riuscito: ${(e as Error).message}`, "errore");
      setBusy(false);
    }
  };

  // ---- playlist: double confirmation
  if (step === "riepilogo" && isPlaylist) {
    const kind = EXPORT_MODES.find((m) => m.id === opts.mode)!.label;
    return (
      <Modal title="Riepilogo dell'export" label="riepilogo-export" onClose={close} width={480}>
        <dl className="grid grid-cols-[130px_1fr] gap-x-4 gap-y-2 text-[13px]">
          <dt className="text-fog-400">Playlist</dt>
          <dd className="text-fog-100">{target.playlist.name}</dd>
          <dt className="text-fog-400">Brani</dt>
          <dd className="text-fog-100" data-testid="riepilogo-brani">
            {songCount}
            {prepared?.skipped ? (
              <span className="ml-2 text-fog-500">({prepared.skipped} non pronti, saltati)</span>
            ) : null}
          </dd>
          <dt className="text-fog-400">Cosa</dt>
          <dd className="text-fog-100">
            {kind}
            {opts.mode !== "accordi" &&
              ` · ${opts.format.toUpperCase()} · ${opts.sampleRate === 44100 ? "44,1" : "48"} kHz`}
          </dd>
          {opts.mode !== "accordi" && (
            <>
              <dt className="text-fog-400">Mixer</dt>
              <dd className="text-fog-100">
                {opts.mixer === "playlist" ? "della playlist" : "di ogni brano"}
                {sources[0]?.semitones
                  ? ` · tonalità ${formatSemitones(sources[0].semitones)}`
                  : ""}
              </dd>
              <dt className="text-fog-400">Durata totale</dt>
              <dd className="tabular text-fog-100">{formatTime(totalSec)}</dd>
              <dt className="text-fog-400">Extra</dt>
              <dd className="text-fog-100">
                {[opts.metronome && "metronomo", opts.countIn && "count-in"]
                  .filter(Boolean)
                  .join(", ") || "nessuno"}
              </dd>
            </>
          )}
          <dt className="text-fog-400">Cartella</dt>
          <dd className="break-all text-fog-100">{folder}</dd>
        </dl>
        <Buttons
          onCancel={() => setStep("opzioni")}
          confirm="Conferma"
          onConfirm={() => setStep("conferma")}
        />
      </Modal>
    );
  }
  if (step === "conferma" && isPlaylist) {
    return (
      <Modal title="Sei sicuro?" label="conferma-export" onClose={close} width={440}>
        <p className="text-[13.5px] leading-relaxed text-fog-200">
          Esportare <b>{songCount === 1 ? "1 brano" : `${songCount} brani`}</b> di «
          {target.playlist.name}»?
          {opts.mode !== "accordi" &&
            " Il lavoro continua in sottofondo e può durare alcuni minuti; lo puoi annullare in ogni momento."}
        </p>
        <Buttons
          onCancel={close}
          confirm="Sì, esporta"
          onConfirm={() => void start()}
          disabled={busy}
        />
      </Modal>
    );
  }

  const canStart =
    !!prepared &&
    songCount > 0 &&
    !!folder &&
    !silent &&
    (opts.mode !== "accordi" || hasChords) &&
    !busy;
  return (
    <Modal title={title} label="export" onClose={close} width={480}>
      <Field label="Esporta">
        <Segmented
          value={opts.mode}
          onChange={(mode) => set({ mode })}
          options={EXPORT_MODES}
          testId="export-modo"
        />
      </Field>
      {isPlaylist && opts.mode !== "accordi" && (
        <Field label="Mixer di ogni brano">
          <Segmented
            value={opts.mixer}
            onChange={(mixer) => set({ mixer })}
            testId="export-mixer"
            options={[
              {
                id: "playlist",
                label: "Della playlist",
                title: "Volumi e tracce mute di «Riproduci playlist»",
              },
              {
                id: "brano",
                label: "Di ogni brano",
                title: "Il mixer salvato aprendo il brano nell'editor",
              },
            ]}
          />
        </Field>
      )}
      {opts.mode !== "accordi" ? (
        <>
          <Field label="Formato file">
            <Segmented
              value={opts.format}
              onChange={(format) => set({ format })}
              options={EXPORT_FORMATS}
              testId="export-formato"
            />
          </Field>
          <Field label="Frequenza di campionamento (kHz)">
            <Segmented
              value={opts.sampleRate}
              onChange={(sampleRate) => set({ sampleRate })}
              options={SAMPLE_RATES.map((r) => ({ id: r, label: r === 44100 ? "44,1" : "48" }))}
            />
          </Field>
          {loop && (
            <Field label="Parte del brano">
              <Segmented
                value={opts.onlyLoop ? "loop" : "tutto"}
                onChange={(v) => set({ onlyLoop: v === "loop" })}
                testId="export-parte"
                options={[
                  { id: "tutto", label: "Brano intero" },
                  {
                    id: "loop",
                    label: `Solo il loop A-B (${formatTime(loop.start)}–${formatTime(loop.end)})`,
                  },
                ]}
              />
            </Field>
          )}
          <div className="flex flex-col gap-3 pt-1">
            <Switch
              label="Includi il metronomo"
              on={opts.metronome}
              onChange={(metronome) => set({ metronome })}
              disabled={!!prepared && !hasBeats}
              hint="serve l'analisi delle battute"
              testId="export-metronomo"
            />
            <Switch
              label="Includi il count in"
              on={opts.countIn}
              onChange={(countIn) => set({ countIn })}
              disabled={!!prepared && !hasBeats}
              hint="serve l'analisi delle battute"
              testId="export-countin"
            />
          </div>
          {live &&
            (live.tempo !== 1 ||
              live.semitones !== 0 ||
              Math.abs(live.tuningHz - live.songTuningHz) > 0.05) && (
              <p className="text-[12px] text-fog-400">
                Si esporta come lo senti ora: tempo {Math.round(live.tempo * 100)}%, tonalità{" "}
                {formatSemitones(live.semitones).toLowerCase()}
                {Math.abs(live.tuningHz - live.songTuningHz) > 0.05 && `, La ${live.tuningHz} Hz`}.
              </p>
            )}
          {silent && (
            <p className="flex items-center gap-2 text-[12.5px] text-coral">
              <CircleAlert size={14} /> Tutte le tracce sono mute: non c'è niente da esportare.
            </p>
          )}
        </>
      ) : (
        <p className="text-[12.5px] leading-relaxed text-fog-400">
          {hasChords || !prepared
            ? "Un PDF da stampare con gli accordi battuta per battuta (nella tonalità che hai scelto) e gli schemi per chitarra."
            : "Nessun accordo da stampare: prima analizza gli accordi del brano (pannello Accordi)."}
          {isPlaylist &&
            hasChords &&
            " Un brano per pagina; i brani senza accordi hanno una pagina vuota."}
        </p>
      )}
      <Field label="Cartella">
        <div className="flex items-center gap-2">
          <div
            className="min-w-0 flex-1 truncate rounded-xl bg-sea-950/60 px-3 py-2 text-[12.5px] text-fog-200 ring-1 ring-white/6"
            title={folder}
            data-testid="export-cartella"
          >
            {folder || "…"}
          </div>
          {bridge() && (
            <button
              type="button"
              onClick={() => void pickFolder()}
              className="rounded-xl px-3 py-2 text-[12.5px] font-medium text-lagoon ring-1 ring-lagoon/40 hover:bg-lagoon/10"
            >
              Cambia…
            </button>
          )}
        </div>
      </Field>
      {isPlaylist && prepared && (
        <p className="text-[12px] text-fog-400">
          {songCount === 1 ? "1 brano pronto" : `${songCount} brani pronti`}
          {prepared.skipped ? ` (${prepared.skipped} non pronti, saltati)` : ""}
          {opts.mode !== "accordi" && songCount > 0 && ` · ${formatTime(totalSec)} di musica`}
        </p>
      )}
      <button
        type="button"
        disabled={!canStart}
        data-testid="export-avvia"
        onClick={() => (isPlaylist ? setStep("riepilogo") : void start())}
        className="mt-1 flex items-center justify-center gap-2 rounded-xl bg-lagoon/90 py-3 text-[13.5px] font-semibold text-sea-900 shadow-[0_0_24px_rgba(34,195,214,0.25)] transition hover:bg-lagoon disabled:opacity-40"
      >
        {(busy || !prepared) && <LoaderCircle size={15} className="animate-spin" />}
        {actionLabel(opts.mode, isPlaylist)}
      </button>
    </Modal>
  );
}

// ---------------------------------------------------------------- running exports
/** Bottom-left cards: progress of the exports, cancel, open the folder at the end. */
export function ExportJobs() {
  const jobs = useLibrary((s) => s.jobs);
  const done = useExportDialog((s) => s.done);
  const cancel = useLibrary((s) => s.cancel);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const shown = [...jobs, ...done]
    .filter((j) => j.kind === "esporta" && !hidden.has(j.id))
    .slice(-3);
  if (!shown.length) return null;
  const hide = (id: string) => setHidden((h) => new Set(h).add(id));
  return (
    <div className="pointer-events-none fixed bottom-[108px] left-6 z-40 flex w-[360px] flex-col gap-2">
      {shown.map((j) => (
        <ExportJobCard
          key={j.id}
          job={j}
          onCancel={() => void cancel(j.id)}
          onHide={() => hide(j.id)}
        />
      ))}
    </div>
  );
}

function ExportJobCard({ job, onCancel, onHide }: { job: Job; onCancel(): void; onHide(): void }) {
  const active = job.state === "in_coda" || job.state === "in_corso";
  const status =
    job.state === "in_coda"
      ? "In coda"
      : job.state === "in_corso"
        ? job.step || "In corso"
        : job.state === "completato"
          ? "Fatto"
          : job.state === "annullato"
            ? "Annullato"
            : "Errore";
  return (
    <div
      className="glass fade-up pointer-events-auto rounded-2xl px-4 py-3 text-[13px] shadow-[0_12px_30px_rgba(0,0,0,0.4)] ring-1 ring-white/10"
      data-testid="export-job"
      data-state={job.state}
    >
      <div className="flex items-center gap-3">
        {job.state === "errore" ? (
          <CircleAlert size={16} className="shrink-0 text-coral" />
        ) : active ? (
          <LoaderCircle size={16} className="shrink-0 animate-spin text-lagoon" />
        ) : (
          <Music size={16} className="shrink-0 text-palm" />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium text-fog-100">Export: {job.source}</div>
          <div className="truncate text-[11.5px] text-fog-400" title={job.error ?? status}>
            {job.state === "errore" ? job.error : status}
            {job.state === "in_corso" && (
              <span className="tabular ml-2 text-fog-100">{Math.round(job.progress * 100)}%</span>
            )}
          </div>
        </div>
        {job.state === "completato" && job.output && bridge() && (
          <button
            type="button"
            onClick={() => void bridge()!.showPath(job.output!)}
            data-testid="export-apri"
            className="flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] text-lagoon hover:bg-lagoon/10"
          >
            <FolderOpen size={14} /> Apri cartella
          </button>
        )}
        <button
          type="button"
          title={active ? "Annulla l'export" : "Chiudi"}
          aria-label={active ? "Annulla l'export" : "Chiudi"}
          onClick={active ? onCancel : onHide}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-fog-500 hover:bg-white/8 hover:text-fog-100"
        >
          <X size={15} />
        </button>
      </div>
      {active && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/6">
          <div
            className="progress-shimmer h-full rounded-full transition-[width] duration-500"
            style={{ width: `${Math.max(2, job.progress * 100)}%` }}
          />
        </div>
      )}
    </div>
  );
}
