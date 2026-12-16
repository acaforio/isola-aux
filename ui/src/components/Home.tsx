import {
  CircleAlert,
  Download,
  FileAudio,
  ListPlus,
  ListVideo,
  LoaderCircle,
  Music,
  Pencil,
  Play,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import logo from "../assets/isola-logo.jpg";
import { bridge, type Job, type SongMeta } from "../lib/api";
import { LINK_IMPORT, LinkImportField } from "@estensioni/link";
import { formatTime, JOB_STEP_LABEL } from "../lib/format";
import { countIn, regenerating, visibleSongs, type LibraryView } from "../lib/library";
import { useLibrary } from "../store/library";
import { usePlayer } from "../store/player";
import { CoverArt } from "./CoverArt";
import { useExportDialog } from "./ExportDialog";
import { SongMenuButton, useDialogs } from "./LibraryDialogs";

function ImportPanel() {
  const importSource = useLibrary((s) => s.importSource);
  const toast = usePlayer((s) => s.toast);
  const [over, setOver] = useState(false);

  const submit = async (source: string) => {
    if (!source.trim()) return;
    try {
      await importSource(source.trim());
      toast("Brano aggiunto alla coda di elaborazione");
    } catch (e) {
      toast(`Import non riuscito: ${(e as Error).message}`, "errore");
    }
  };

  const pick = async () => {
    const path = await bridge()?.pickFile();
    if (path) await submit(path);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const file = e.dataTransfer.files[0];
        const path = file ? bridge()?.pathForFile(file) : null;
        if (path) void submit(path);
        else {
          const text =
            e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
          if (text && LINK_IMPORT) void submit(text);
        }
      }}
      className={`relative overflow-hidden rounded-3xl p-[1.5px] transition-transform duration-300 ${over ? "scale-[1.01]" : ""}`}
    >
      {/* animated neon border */}
      <div
        className={`progress-shimmer absolute inset-0 transition-opacity duration-300 ${over ? "opacity-100" : "opacity-35"}`}
      />
      <div className="relative flex flex-col gap-5 rounded-[22px] bg-sea-850/95 p-7">
        <div className="flex items-center gap-4">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-white/5 text-fog-100 ring-1 ring-white/10">
            <Upload size={22} />
          </div>
          <div>
            <div className="font-display text-lg font-bold">Trascina qui un brano o un video</div>
            <div className="text-[13px] text-fog-400">
              MP3, WAV, FLAC, M4A, MP4, MKV…{LINK_IMPORT && " oppure il link di un video"}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void pick()}
            className="ml-auto flex items-center gap-2 rounded-xl bg-fog-100 px-4 py-2.5 text-[13px] font-semibold text-sea-900 shadow-[0_0_24px_rgba(232,239,245,0.25)] transition-transform hover:scale-[1.03] active:scale-95"
          >
            <FileAudio size={16} /> Scegli file…
          </button>
        </div>
        <LinkImportField onImport={submit} />
      </div>
    </div>
  );
}

const STATE_LABEL: Record<Job["state"], string> = {
  in_coda: "In coda",
  in_corso: "In corso",
  completato: "Completato",
  errore: "Errore",
  annullato: "Annullato",
};

function JobCard({ job }: { job: Job }) {
  const cancel = useLibrary((s) => s.cancel);
  const active = job.state === "in_coda" || job.state === "in_corso";
  const file = job.source.split(/[\\/]/).pop() || job.source;
  const name =
    job.kind === "modelli"
      ? "Modelli AI"
      : job.kind === "analisi"
        ? `Analisi: ${job.source}`
        : job.kind === "rigenera"
          ? `Rigenerazione: ${job.source}`
          : file;
  return (
    <div className="fade-up flex items-center gap-4 rounded-2xl bg-sea-800/60 px-4 py-3 ring-1 ring-white/6">
      <div className="grid h-9 w-9 place-items-center rounded-xl bg-white/5">
        {job.state === "errore" ? (
          <CircleAlert size={18} className="text-coral" />
        ) : active ? (
          <LoaderCircle size={18} className="animate-spin text-lagoon" />
        ) : (
          <Music size={18} className="text-palm" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-3">
          <span className="truncate text-[13px] font-medium text-fog-100">{name}</span>
          <span className="ml-auto shrink-0 text-[11.5px] text-fog-400">
            {job.state === "in_corso"
              ? (JOB_STEP_LABEL[job.step] ?? job.step)
              : STATE_LABEL[job.state]}
            {job.state === "in_corso" && (
              <span className="tabular ml-2 text-fog-100">{Math.round(job.progress * 100)}%</span>
            )}
          </span>
        </div>
        {active ? (
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/6">
            <div
              className="progress-shimmer h-full rounded-full transition-[width] duration-500"
              style={{ width: `${Math.max(2, job.progress * 100)}%` }}
            />
          </div>
        ) : job.error ? (
          <div className="mt-1 truncate text-[12px] text-coral/90" title={job.error}>
            {job.error}
          </div>
        ) : null}
      </div>
      {active && (
        <button
          type="button"
          title="Annulla"
          onClick={() => void cancel(job.id)}
          className="grid h-7 w-7 place-items-center rounded-lg text-fog-500 hover:bg-white/8 hover:text-fog-100"
        >
          <X size={15} />
        </button>
      )}
    </div>
  );
}

const STATUS: Record<string, { label: string; color: string }> = {
  pronto: { label: "Pronto", color: "#3ddc7e" },
  separato: { label: "Quasi pronto", color: "#ffbf3c" },
  importato: { label: "Non separato", color: "#8ea2b4" },
  in_importazione: { label: "In importazione", color: "#ffbf3c" },
};

function SongCard({ song, index }: { song: SongMeta; index: number }) {
  const openSong = usePlayer((s) => s.openSong);
  const playlistMode = usePlayer((s) => s.playlistMode);
  const openDialog = useDialogs((s) => s.open);
  const job = useLibrary((s) => regenerating(song.id, s.jobs));
  const ready = song.status === "pronto" && !job;
  const st = job
    ? { label: "In rigenerazione", color: "#ffbf3c" }
    : (STATUS[song.status] ?? { label: song.status, color: "#8ea2b4" });
  return (
    <div
      style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}
      className="fade-up group relative rounded-2xl bg-sea-800/50 ring-1 ring-white/6 transition-all duration-300 hover:-translate-y-1 hover:bg-sea-750/80 hover:shadow-[0_18px_40px_-18px_rgba(34,195,214,0.45)] hover:ring-white/15"
    >
      <button
        type="button"
        disabled={!ready}
        onClick={() =>
          playlistMode
            ? openDialog({ type: "stop-playlist", songId: song.id })
            : void openSong(song.id)
        }
        data-testid={`song-${song.id}`}
        className="flex w-full flex-col gap-3 p-3 text-left disabled:cursor-default"
      >
        <div className="relative aspect-square w-full overflow-hidden rounded-xl">
          <CoverArt song={song} rounded="rounded-xl" />
          {ready && (
            <div className="absolute inset-0 grid place-items-center bg-sea-950/40 opacity-0 backdrop-blur-[2px] transition-opacity duration-300 group-hover:opacity-100">
              <div className="grid h-14 w-14 place-items-center rounded-full bg-fog-100 text-sea-900 shadow-[0_0_30px_rgba(255,255,255,0.4)]">
                <Play size={24} className="ml-0.5 fill-current" />
              </div>
            </div>
          )}
          {job && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-sea-950/70 px-5 backdrop-blur-[2px]">
              <LoaderCircle size={26} className="animate-spin text-lagoon" />
              <div className="text-center text-[11.5px] text-fog-200">
                {job.state === "in_coda" ? "In coda…" : (JOB_STEP_LABEL[job.step] ?? job.step)}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="progress-shimmer h-full rounded-full transition-[width] duration-500"
                  style={{ width: `${Math.max(2, job.progress * 100)}%` }}
                />
              </div>
            </div>
          )}
        </div>
        <div className="min-w-0 px-1">
          <div className="truncate pr-6 font-display text-[14px] font-bold text-fog-100">
            {song.title}
          </div>
          <div className="truncate text-[12px] text-fog-400">
            {song.artist || "Artista sconosciuto"}
          </div>
          <div className="mt-2 flex items-center gap-2 text-[11px] text-fog-500">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ background: st.color, boxShadow: `0 0 6px ${st.color}` }}
            />
            <span>
              {st.label}
              {job?.state === "in_corso" && ` ${Math.round(job.progress * 100)}%`}
            </span>
            <span className="tabular ml-auto">{formatTime(song.duration)}</span>
          </div>
        </div>
      </button>
      <SongMenuButton
        song={song}
        className="absolute right-2.5 bottom-[52px] grid h-7 w-7 place-items-center rounded-lg text-fog-400 transition-colors hover:bg-white/10 hover:text-fog-100 aria-expanded:bg-white/10 aria-expanded:text-fog-100"
      />
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
  count,
  testId,
}: {
  active: boolean;
  onClick(): void;
  children: ReactNode;
  count?: number;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      aria-pressed={active}
      className={`flex h-8 items-center gap-2 rounded-full px-3.5 text-[12.5px] font-medium ring-1 transition-colors ${
        active
          ? "bg-fog-100 text-sea-900 ring-fog-100"
          : "text-fog-300 ring-white/10 hover:bg-white/6 hover:text-fog-100"
      }`}
    >
      <span className="max-w-[220px] truncate">{children}</span>
      {count !== undefined && (
        <span className={`tabular text-[11px] ${active ? "text-sea-900/60" : "text-fog-500"}`}>
          {count}
        </span>
      )}
    </button>
  );
}

function PlaylistBar() {
  const { songs, playlists, view, setView } = useLibrary();
  const openDialog = useDialogs((s) => s.open);
  const loose = visibleSongs(songs, playlists, { kind: "senza" }, "").length;
  const is = (v: LibraryView) =>
    v.kind === view.kind &&
    (v.kind !== "playlist" || (view.kind === "playlist" && v.id === view.id));
  const current = view.kind === "playlist" ? playlists.find((p) => p.id === view.id) : undefined;
  const tool =
    "grid h-8 w-8 place-items-center rounded-full text-fog-400 ring-1 ring-white/10 hover:bg-white/6 hover:text-fog-100";
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="playlist-bar">
      <Chip
        active={is({ kind: "tutti" })}
        onClick={() => setView({ kind: "tutti" })}
        count={songs.length}
      >
        Tutti i brani
      </Chip>
      <Chip
        active={is({ kind: "senza" })}
        onClick={() => setView({ kind: "senza" })}
        count={loose}
        testId="vista-senza"
      >
        Senza playlist
      </Chip>
      {playlists.length > 0 && <span className="mx-1 h-5 w-px bg-white/10" />}
      {playlists.map((p) => (
        <Chip
          key={p.id}
          active={is({ kind: "playlist", id: p.id })}
          onClick={() => setView({ kind: "playlist", id: p.id })}
          count={countIn(p, songs)}
          testId={`playlist-${p.name}`}
        >
          {p.name}
        </Chip>
      ))}
      <button
        type="button"
        onClick={() => openDialog({ type: "playlist-new" })}
        data-testid="nuova-playlist"
        className="flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] text-lagoon border border-dashed border-lagoon/40 hover:bg-lagoon/10"
      >
        <ListPlus size={15} /> Nuova playlist
      </button>
      {current && (
        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            disabled={countIn(current, songs) === 0}
            onClick={() => openDialog({ type: "play-playlist", playlist: current })}
            data-testid="riproduci-playlist"
            title="Suona i brani della playlist uno dopo l'altro"
            className="mr-1.5 flex h-8 items-center gap-2 rounded-full bg-lagoon/90 px-4 text-[12.5px] font-semibold text-sea-900 shadow-[0_0_20px_rgba(34,195,214,0.3)] transition hover:bg-lagoon disabled:opacity-40"
          >
            <ListVideo size={15} /> Riproduci playlist
          </button>
          <button
            type="button"
            disabled={countIn(current, songs) === 0}
            onClick={() => useExportDialog.getState().open({ kind: "playlist", playlist: current })}
            data-testid="esporta-playlist"
            title="Esporta tutti i brani della playlist (audio o accordi)"
            className="mr-1.5 flex h-8 items-center gap-2 rounded-full px-3.5 text-[12.5px] font-semibold text-fog-200 ring-1 ring-white/12 transition hover:bg-white/6 hover:text-fog-100 disabled:opacity-40"
          >
            <Download size={14} /> Esporta
          </button>
          <button
            type="button"
            title="Rinomina la playlist"
            aria-label="Rinomina la playlist"
            onClick={() => openDialog({ type: "playlist-rename", playlist: current })}
            className={tool}
          >
            <Pencil size={14} />
          </button>
          <button
            type="button"
            title="Elimina la playlist (i brani restano)"
            aria-label="Elimina la playlist"
            data-testid="elimina-playlist"
            onClick={() => openDialog({ type: "playlist-delete", playlist: current })}
            className={`${tool} hover:text-coral`}
          >
            <Trash2 size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

function SearchBox() {
  const { query, setQuery } = useLibrary();
  return (
    <div className="flex h-9 w-[280px] items-center gap-2 rounded-xl bg-sea-950/60 px-3 ring-1 ring-white/8 focus-within:ring-lagoon/60">
      <Search size={15} className="text-fog-500" />
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && setQuery("")}
        placeholder="Cerca titolo o artista…"
        data-testid="cerca"
        className="min-w-0 flex-1 bg-transparent text-[13px] text-fog-100 outline-none"
      />
      {query && (
        <button
          type="button"
          aria-label="Cancella la ricerca"
          onClick={() => setQuery("")}
          className="text-fog-500 hover:text-fog-100"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}

function EmptyLibrary({ children }: { children: ReactNode }) {
  return (
    <div className="grid place-items-center rounded-3xl border border-dashed border-white/10 py-16 text-center text-fog-400">
      <div>{children}</div>
    </div>
  );
}

export function Home() {
  const { songs, playlists, view, query, jobs, loaded } = useLibrary();
  const shown = visibleSongs(songs, playlists, view, query);
  const visibleJobs = jobs
    // exports have their own panel (ExportJobs)
    .filter((j) => j.state !== "completato" && j.kind !== "esporta")
    .slice(-6)
    .reverse();

  return (
    <main className="min-h-0 flex-1 overflow-y-auto bg-sea-850">
      <div className="mx-auto flex max-w-[1240px] flex-col gap-10 px-10 pt-8 pb-16">
        {/* hero */}
        <section className="relative grid grid-cols-[1fr_360px] items-center gap-8">
          <div className="fade-up flex flex-col gap-6">
            <div>
              <div className="mb-3 font-display text-[11px] font-semibold tracking-[0.3em] text-lagoon uppercase">
                Il tuo studio personale
              </div>
              <h1 className="font-display text-[44px] leading-[1.05] font-extrabold tracking-tight">
                Separa. Ascolta.
                <br />
                <span className="bg-gradient-to-r from-coral via-orchid to-lagoon bg-clip-text text-transparent">
                  Suona sopra.
                </span>
              </h1>
              <p className="mt-4 max-w-[540px] text-[15px] leading-relaxed text-fog-400">
                Importa un brano: Isola Aux lo divide in voce, batteria, basso, chitarra e il resto.
                Poi alza, abbassa o spegni ogni parte e suonaci sopra.
              </p>
            </div>
            <ImportPanel />
          </div>
          <div className="relative hidden aspect-square lg:block">
            <img
              src={logo}
              alt="Isola Aux"
              draggable={false}
              className="h-full w-full animate-[float-slow_7s_ease-in-out_infinite] object-cover [mask-image:radial-gradient(circle,black_45%,transparent_70%)]"
            />
          </div>
        </section>

        {visibleJobs.length > 0 && (
          <section className="flex flex-col gap-3">
            <h2 className="font-display text-[12px] font-semibold tracking-[0.22em] text-fog-500 uppercase">
              In elaborazione
            </h2>
            <div className="grid gap-2.5 md:grid-cols-2">
              {visibleJobs.map((j) => (
                <JobCard key={j.id} job={j} />
              ))}
            </div>
          </section>
        )}

        <section className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-baseline gap-4">
              <h2 className="font-display text-[22px] font-bold">La tua libreria</h2>
              <span className="text-[12.5px] text-fog-500">
                {songs.length === 1 ? "1 brano" : `${songs.length} brani`}
              </span>
            </div>
            {songs.length > 0 && <SearchBox />}
          </div>
          {songs.length > 0 && <PlaylistBar />}
          {loaded && songs.length === 0 ? (
            <EmptyLibrary>
              <div className="font-display text-lg text-fog-300">Nessun brano, per ora</div>
              <div className="mt-1 text-[13px]">Trascina un file qui sopra per iniziare.</div>
            </EmptyLibrary>
          ) : shown.length === 0 && loaded ? (
            <EmptyLibrary>
              {query.trim() ? (
                <div className="text-[13.5px]">Nessun brano trovato per «{query.trim()}»</div>
              ) : view.kind === "playlist" ? (
                <>
                  <div className="font-display text-lg text-fog-300">Questa playlist è vuota</div>
                  <div className="mt-1 text-[13px]">
                    Aggiungi i brani dal menu ⋯ di ogni brano, in «Tutti i brani».
                  </div>
                </>
              ) : (
                <div className="text-[13.5px]">Tutti i brani sono in almeno una playlist.</div>
              )}
            </EmptyLibrary>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(184px,1fr))] gap-5">
              {shown.map((s, i) => (
                <SongCard key={s.id} song={s} index={i} />
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
