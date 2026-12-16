import {
  Download,
  FastForward,
  Pause,
  Play,
  RefreshCcw,
  Repeat,
  Rewind,
  SkipBack,
  Square,
  Volume2,
} from "lucide-react";
import { useRef } from "react";
import { formatTime } from "../lib/format";
import { barAt } from "../lib/metronome";
import { useFrame } from "../lib/raf";
import { formatDb, faderToGain, UNITY_FADER } from "../lib/stems";
import { engine, meters, usePlayer } from "../store/player";
import { CoverArt } from "./CoverArt";
import { useExportDialog } from "./ExportDialog";
import { Fader, IconButton } from "./controls";
import { Mark } from "./Brand";
import { MetronomeButton } from "./MetronomePanel";
import { TempoPill } from "./TempoPanel";

function Timecode() {
  const cur = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLSpanElement>(null);
  const duration = usePlayer((s) => s.duration);
  const grid = usePlayer((s) => s.grid);
  useFrame(() => {
    const pos = engine().position();
    if (cur.current) cur.current.textContent = formatTime(pos, true);
    if (bar.current && grid) {
      const b = barAt(grid, pos);
      bar.current.textContent = `Battuta ${b.bar}${b.beat ? `.${b.beat}` : ""}`;
    }
  });
  return (
    <div className="flex flex-col" data-testid="timecode">
      <div className="flex items-baseline gap-1.5 font-display">
        <span
          ref={cur}
          className="tabular text-[26px] leading-tight font-semibold tracking-tight text-fog-100"
        >
          0:00.0
        </span>
        <span className="tabular text-sm font-medium text-fog-500">/ {formatTime(duration)}</span>
      </div>
      {grid && (
        <div className="tabular text-[11px] text-fog-400" data-testid="bar-position">
          <span ref={bar}>Battuta 0</span>
          <span className="text-fog-500"> di {grid.bars}</span>
        </div>
      )}
    </div>
  );
}

export function Transport() {
  const {
    song,
    playing,
    loading,
    master,
    togglePlay,
    stop,
    skip,
    toStart,
    setMaster,
    restartAudio,
    loop,
    loopOn,
    toggleLoop,
  } = usePlayer();
  const ready = !!song && loading === null;

  return (
    <footer className="glass relative z-30 grid h-[92px] shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-6 px-6">
      <div className="island-line absolute inset-x-0 top-0 h-px opacity-70" />

      {/* now playing */}
      <div className="flex min-w-0 items-center gap-3.5">
        {song && <CoverArt song={song} size={56} />}
        <div className="min-w-0">
          <div className="truncate font-display text-[15px] font-bold text-fog-100">
            {song?.title ?? "—"}
          </div>
          <div className="truncate text-[12.5px] text-fog-400">
            {song?.artist || "Artista sconosciuto"}
          </div>
        </div>
      </div>

      {/* controls */}
      <div className="flex items-center gap-7">
        <div className="flex items-center gap-1.5">
          <IconButton
            title={
              loop && loopOn
                ? "Torna all'inizio del loop, punto A (Home)"
                : "Torna all'inizio (Home)"
            }
            onClick={toStart}
            disabled={!ready}
            className="h-9 w-9"
          >
            <SkipBack size={18} />
          </IconButton>
          <IconButton
            title="Indietro di 5 secondi (←)"
            onClick={() => skip(-5)}
            disabled={!ready}
            className="h-10 w-10"
          >
            <Rewind size={20} />
          </IconButton>

          <button
            type="button"
            aria-label={playing ? "Pausa" : "Riproduci"}
            title={playing ? "Pausa (barra spaziatrice)" : "Riproduci (barra spaziatrice)"}
            onClick={togglePlay}
            disabled={!ready}
            data-testid="play"
            className="group relative mx-2 grid h-[58px] w-[58px] place-items-center rounded-full transition-transform duration-150 hover:scale-105 active:scale-95 disabled:opacity-40"
          >
            <span
              className={`ring-conic absolute inset-0 rounded-full ${playing ? "spin-slow" : ""}`}
            />
            <span className="absolute inset-0 rounded-full opacity-60 blur-md ring-conic" />
            <span className="absolute inset-[2.5px] rounded-full bg-sea-900" />
            <span className="absolute inset-[2.5px] rounded-full bg-gradient-to-b from-white/10 to-transparent" />
            {playing ? (
              <Pause size={24} className="relative fill-fog-100 text-fog-100" />
            ) : (
              <Play size={24} className="relative ml-0.5 fill-fog-100 text-fog-100" />
            )}
          </button>

          <IconButton
            title="Avanti di 5 secondi (→)"
            onClick={() => skip(5)}
            disabled={!ready}
            className="h-10 w-10"
          >
            <FastForward size={20} />
          </IconButton>
          <IconButton
            title={loop && loopOn ? "Stop (torna al punto A)" : "Stop"}
            onClick={stop}
            disabled={!ready}
            className="h-9 w-9"
          >
            <Square size={16} className="fill-current" />
          </IconButton>
          <button
            type="button"
            data-testid="loop"
            aria-pressed={loopOn}
            disabled={!ready}
            onClick={toggleLoop}
            title={
              loop
                ? `Loop A-B ${formatTime(loop.start)} – ${formatTime(loop.end)} (L). Tasti A e B: punti al cursore. Doppio clic sul righello: toglie il loop`
                : "Loop A-B (L): ripete un tratto. Trascina sul righello per sceglierlo, oppure tasti A e B"
            }
            className={`ml-1 flex h-9 w-[74px] items-center justify-center gap-1.5 rounded-full text-[12px] font-semibold transition active:scale-95 disabled:pointer-events-none disabled:opacity-30 ${
              loopOn
                ? "bg-sun/15 text-sun ring-1 ring-sun/40"
                : "text-fog-300 hover:bg-white/6 hover:text-fog-100"
            }`}
          >
            <Repeat size={17} />
            {loopOn && loop && <span className="tabular">A-B</span>}
          </button>
        </div>
        <Timecode />
      </div>

      {/* master */}
      <div className="flex items-center justify-end gap-3.5">
        <MetronomeButton disabled={!ready} />
        <TempoPill disabled={!ready} />
        <button
          type="button"
          disabled={!ready}
          onClick={() => {
            const song = usePlayer.getState().song;
            if (song) useExportDialog.getState().open({ kind: "song", song });
          }}
          title="Esporta il brano come lo senti (E)"
          data-testid="apri-export"
          className="flex h-9 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold text-fog-300 ring-1 ring-white/10 transition hover:bg-white/6 hover:text-fog-100 active:scale-95 disabled:pointer-events-none disabled:opacity-30"
        >
          <Download size={15} /> Esporta
        </button>
        <IconButton
          title="Non senti nulla? Riavvia l'audio"
          onClick={restartAudio}
          disabled={!ready}
          className="h-8 w-8"
        >
          <RefreshCcw size={15} />
        </IconButton>
        <div className="flex w-44 flex-col gap-1">
          <div className="flex items-center justify-between text-[10.5px] tracking-[0.16em] text-fog-500 uppercase">
            <span className="flex items-center gap-1.5">
              <Volume2 size={13} /> Master
            </span>
            <span className="tabular tracking-normal normal-case">
              {formatDb(faderToGain(master))} dB
            </span>
          </div>
          <Fader
            label="Volume generale"
            value={master}
            unity={UNITY_FADER}
            color="#b4c3d1"
            onChange={setMaster}
            level={() => meters.master}
          />
        </div>
        <div className="grid place-items-center">
          <Mark size={54} live />
        </div>
      </div>
    </footer>
  );
}
