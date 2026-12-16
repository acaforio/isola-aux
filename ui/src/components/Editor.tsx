import { Maximize2, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef } from "react";
import { engine, usePlayer } from "../store/player";
import { useExportDialog } from "./ExportDialog";
import { IconButton } from "./controls";
import { Logo } from "./Brand";
import { ChordStrip } from "./Chords";
import { Dock } from "./Dock";
import { Overview } from "./Overview";
import { RULER_H, Timeline, useSize, useView } from "./Timeline";
import { TrackHeader } from "./TrackHeader";

function LoadingVeil({ progress }: { progress: number }) {
  return (
    <div className="absolute inset-0 z-20 grid place-items-center bg-sea-900/80 backdrop-blur-sm">
      <div className="flex flex-col items-center gap-5">
        <div className="animate-[float-slow_3s_ease-in-out_infinite]">
          <Logo className="h-[130px] w-[130px]" />
        </div>
        <div className="text-sm text-fog-300">Carico le tracce nel motore audio…</div>
        <div className="h-1.5 w-64 overflow-hidden rounded-full bg-white/6">
          <div
            className="progress-shimmer h-full rounded-full transition-[width] duration-300"
            style={{ width: `${Math.max(4, progress * 100)}%` }}
          />
        </div>
      </div>
    </div>
  );
}

function useShortcuts() {
  const {
    togglePlay,
    skip,
    toStart,
    setZoom,
    toggleLoop,
    setLoopPoint,
    toggleMetronome,
    toggleChordsPanel,
    toggleLyricsPanel,
  } = usePlayer();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable) return;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        skip(e.shiftKey ? -1 : -5);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        skip(e.shiftKey ? 1 : 5);
      } else if (e.key === "Home") {
        toStart();
      } else if (e.key === "0" && e.ctrlKey) {
        setZoom(null);
      } else if (e.ctrlKey || e.altKey || e.metaKey) {
        return;
      } else if (e.key === "l" || e.key === "L") {
        toggleLoop();
      } else if (e.key === "a" || e.key === "A") {
        setLoopPoint("a");
      } else if (e.key === "b" || e.key === "B") {
        setLoopPoint("b");
      } else if (e.key === "m" || e.key === "M") {
        toggleMetronome();
      } else if (e.key === "c" || e.key === "C") {
        toggleChordsPanel();
      } else if (e.key === "t" || e.key === "T") {
        toggleLyricsPanel();
      } else if (e.key === "e" || e.key === "E") {
        const { song, loading } = usePlayer.getState();
        if (song && loading === null) useExportDialog.getState().open({ kind: "song", song });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    togglePlay,
    skip,
    toStart,
    setZoom,
    toggleLoop,
    setLoopPoint,
    toggleMetronome,
    toggleChordsPanel,
    toggleLyricsPanel,
  ]);
}

export function Editor() {
  const { tracks, loading, song, resetMixer, setZoom, duration, metronome } = usePlayer();
  const lanes = useRef<HTMLDivElement>(null);
  const { w } = useSize(lanes);
  const { pps, scroll, zoomed, fit } = useView(w);
  useShortcuts();

  const anySolo = tracks.some((t) => t.solo && !t.empty);
  const stems = tracks.filter((t) => t.id !== "click");
  const emptyCount = stems.filter((t) => t.empty).length;
  const activeCount = stems.length - emptyCount;
  const zoomBy = (f: number) => {
    const center = zoomed ? scroll + w / pps / 2 : engine().position();
    setZoom(pps * f, center, w / 2);
  };

  if (!song) return null;
  const notSeparated = song.stems.length === 0;

  return (
    <main className="relative flex min-h-0 flex-1 flex-col bg-sea-850">
      {loading !== null && <LoadingVeil progress={loading} />}

      {!notSeparated && (
        <div className="px-4 pt-3">
          <ChordStrip />
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-[312px_1fr] grid-rows-[64px_1fr] gap-x-4 gap-y-3 p-4 pb-3">
        {/* top-left: mixer title */}
        <div className="flex items-center justify-between px-1">
          <div>
            <div className="font-display text-[11px] font-semibold tracking-[0.22em] text-fog-500 uppercase">
              Mixer
            </div>
            <div className="text-[12.5px] text-fog-300">
              {activeCount} tracce attive{emptyCount > 0 && ` · ${emptyCount} vuota`}
            </div>
          </div>
          <button
            type="button"
            onClick={resetMixer}
            title="Riporta volumi, pan, mute e solo come all'inizio"
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] text-fog-400 ring-1 ring-white/8 transition-colors hover:bg-white/5 hover:text-fog-100"
          >
            <RotateCcw size={13} /> Azzera
          </button>
        </div>

        {/* top-right: overview + zoom */}
        <div className="flex min-w-0 items-center gap-3">
          <div className="h-full min-w-0 flex-1">
            <Overview timelineWidth={w} />
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-0.5 rounded-xl bg-sea-950/60 p-1 ring-1 ring-white/6">
              <IconButton
                title="Riduci zoom"
                onClick={() => zoomBy(1 / 1.6)}
                className="h-7 w-7"
                disabled={!zoomed}
              >
                <ZoomOut size={15} />
              </IconButton>
              <IconButton
                title="Aumenta zoom (Ctrl + rotellina)"
                onClick={() => zoomBy(1.6)}
                className="h-7 w-7"
                disabled={!duration}
              >
                <ZoomIn size={15} />
              </IconButton>
              <IconButton
                title="Tutto il brano (Ctrl+0)"
                onClick={() => setZoom(null)}
                className="h-7 w-7"
                disabled={!zoomed}
              >
                <Maximize2 size={14} />
              </IconButton>
            </div>
            <div className="tabular text-center text-[10px] text-fog-500">
              {Math.round((pps / fit) * 100)}%
            </div>
          </div>
        </div>

        {/* track headers, aligned with the lanes below the ruler */}
        <div
          className="flex min-h-0 flex-col gap-2"
          style={{ paddingTop: RULER_H + 4, paddingBottom: 4 }}
        >
          {tracks.map((t, i) =>
            t.id === "click" && !metronome.showTrack ? null : (
              <div key={t.id} className="min-h-0 flex-1">
                <TrackHeader index={i} track={t} dimmed={!t.empty && anySolo && !t.solo} />
              </div>
            ),
          )}
        </div>

        {/* timeline */}
        <div ref={lanes} className="relative min-h-0 min-w-0">
          {notSeparated ? (
            <div className="grid h-full place-items-center text-fog-400">
              Questo brano non è ancora stato separato.
            </div>
          ) : (
            <>
              <Timeline />
              <Dock />
            </>
          )}
        </div>
      </div>
    </main>
  );
}
