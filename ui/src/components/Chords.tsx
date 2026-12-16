// Chords of the song (analysis.json): a strip with one tile per bar above the editor,
// and the "Accordi" panel with the chord playing now, the next ones and their guitar
// diagrams. Names follow the pitch shift (Ebm -> Em). Beats and chords are computed only
// when the user asks. The playing tile and the countdown are updated per frame in the
// DOM, not in React state.
import { ClipboardPaste, Guitar, RotateCcw, Undo2, Wand2, X } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  NO_CHORD,
  barTiles,
  chordIndexAt,
  chordName,
  keyName,
  simplifyAll,
  tileIndexAt,
  transpose,
  upcoming,
  type BarTile,
  type Chord,
  type ChordMethod,
  type ChordSegment,
  type KeyInfo,
} from "../lib/chords";
import { formatHz } from "../lib/tempo";
import { beatIndexAt } from "../lib/metronome";
import { useFrame } from "../lib/raf";
import { engine, jobNote, shiftWords, usePlayer } from "../store/player";
import { ChordDiagram } from "./ChordDiagram";
import { ChordEditor } from "./ChordEditor";
import { Switch } from "./MetronomePanel";

const TILE_W = 92;
const GAP = 6;
const STEP = TILE_W + GAP;

export const METHOD_LABEL: Record<ChordMethod, string> = {
  "lv-chordia": "riconoscimento completo",
  librosa: "riconoscimento rapido",
  testo: "dal testo incollato",
  lab: "da file .lab",
};

/** Chords as shown (simplified or not) and their names in the shifted key. */
export function useChordView() {
  const chords = usePlayer((s) => s.chords);
  const key = usePlayer((s) => s.key);
  const semitones = usePlayer((s) => s.semitones);
  const simplified = usePlayer((s) => s.chordView.simplified);
  const shown = useMemo(
    () => (chords && simplified ? simplifyAll(chords) : chords),
    [chords, simplified],
  );
  const name = useCallback(
    (c: Chord) => chordName(c, key, semitones, simplified),
    [key, semitones, simplified],
  );
  return { shown, name, semitones };
}

function Tile({
  tile,
  repeat,
  name,
  onPick,
  onEdit,
  setRef,
}: {
  tile: BarTile;
  repeat: boolean;
  name: (c: ChordSegment) => string;
  onPick: () => void;
  onEdit: (rect: DOMRect) => void;
  setRef: (el: HTMLButtonElement | null) => void;
}) {
  const many = tile.chords.length > 1;
  return (
    <button
      type="button"
      ref={setRef}
      onClick={onPick}
      onDoubleClick={(e) => onEdit(e.currentTarget.getBoundingClientRect())}
      onContextMenu={(e) => {
        e.preventDefault();
        onEdit(e.currentTarget.getBoundingClientRect());
      }}
      title={`Battuta ${tile.bar || "iniziale"}: clic per andare qui, doppio clic per correggere`}
      data-testid="chord-tile"
      style={{ width: TILE_W }}
      className="group relative flex h-full shrink-0 items-center justify-center overflow-hidden rounded-lg bg-sea-800/70 ring-1 ring-white/6 transition-colors hover:bg-sea-750 data-[current=true]:bg-lagoon/14 data-[current=true]:ring-lagoon/55"
    >
      <span className="tabular absolute top-1 left-1.5 text-[9.5px] text-fog-500">
        {tile.bar || "·"}
      </span>
      <span
        className={`flex w-full items-center justify-center gap-1 px-1 font-display font-bold ${
          many ? "text-[13px]" : "text-[17px]"
        } ${repeat ? "text-fog-500 group-data-[current=true]:text-fog-300" : "text-fog-100"}`}
      >
        {tile.chords.map((c, k) => (
          <span key={k} data-chord className={`truncate ${c.root === null ? "text-fog-500" : ""}`}>
            {k > 0 && <span className="mr-1 font-normal text-fog-500">·</span>}
            {name(c)}
          </span>
        ))}
      </span>
      <span
        data-progress
        className="absolute bottom-0 left-0 hidden h-[3px] bg-lagoon/80 group-data-[current=true]:block"
      />
    </button>
  );
}

function actionClass(primary = false) {
  return `flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium ring-1 transition disabled:pointer-events-none disabled:opacity-50 ${
    primary
      ? "bg-lagoon/15 text-lagoon ring-lagoon/40 hover:bg-lagoon/25"
      : "bg-white/4 text-fog-300 ring-white/8 hover:bg-white/8 hover:text-fog-100"
  }`;
}

/** What the strip shows before there are chords: progress, or the buttons to get them. */
function StripPlaceholder() {
  const { grid, analysisJob, startAnalysis, setChordImportOpen } = usePlayer();
  const running = analysisJob && analysisJob.state !== "errore";
  const note = jobNote(analysisJob, "chords") ?? jobNote(analysisJob, "beats");
  return (
    <div
      data-testid="chord-strip-empty"
      className="flex h-full items-center gap-3 rounded-lg px-4 text-[12.5px] text-fog-400 ring-1 ring-white/6"
    >
      <Guitar size={16} className="shrink-0 text-fog-500" />
      {running ? (
        <span>{note}</span>
      ) : (
        <>
          <span className="min-w-0 truncate">
            {analysisJob?.state === "errore"
              ? "Analisi non riuscita."
              : grid
                ? "Accordi non ancora riconosciuti."
                : "Battute e accordi si calcolano su richiesta (circa 30 secondi)."}
          </span>
          <button
            type="button"
            data-testid="analyze-song"
            onClick={() => void startAnalysis({ beats: !grid, chords: true })}
            className={actionClass(true)}
          >
            <Wand2 size={13} />
            {analysisJob?.state === "errore"
              ? "Riprova"
              : grid
                ? "Analizza gli accordi"
                : "Analizza il brano"}
          </button>
          <button type="button" onClick={() => setChordImportOpen(true)} className={actionClass()}>
            <ClipboardPaste size={13} /> Incolla accordi
          </button>
        </>
      )}
    </div>
  );
}

/** Strip of bar tiles above the editor; follows the playhead. */
export function ChordStrip() {
  const { grid, duration, seek } = usePlayer();
  const { shown, name } = useChordView();
  const tiles = useMemo(
    () => (shown ? barTiles(grid, shown, duration) : []),
    [shown, grid, duration],
  );
  const box = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const els = useRef<Array<HTMLButtonElement | null>>([]);
  const view = useRef({ x: 0, current: -1, follow: true });
  const [editing, setEditing] = useState<{ tile: BarTile; rect: DOMRect } | null>(null);
  const closeEditor = useCallback(() => setEditing(null), []);

  useFrame(() => {
    const v = view.current;
    if (!tiles.length || !row.current || !box.current) return;
    const pos = engine().position();
    const i = tileIndexAt(tiles, pos);
    if (i !== v.current || !els.current[i]?.hasAttribute("data-current")) {
      els.current[v.current]?.removeAttribute("data-current");
      els.current[i]?.setAttribute("data-current", "true");
      v.current = i;
      v.follow = true;
    }
    const t = tiles[i]!;
    const bar = els.current[i]?.querySelector<HTMLElement>("[data-progress]");
    if (bar)
      bar.style.width = `${Math.min(1, Math.max(0, (pos - t.start) / (t.end - t.start || 1))) * 100}%`;
    const maxX = Math.max(0, tiles.length * STEP - GAP - box.current.clientWidth);
    if (v.follow) {
      // the playing tile stays second from the left
      const target = Math.min(maxX, Math.max(0, (i - 1) * STEP));
      v.x += Math.abs(target - v.x) < 0.5 ? target - v.x : (target - v.x) * 0.18;
    }
    v.x = Math.min(maxX, Math.max(0, v.x));
    row.current.style.transform = `translateX(${-v.x}px)`;
  });

  return (
    <div
      ref={box}
      data-testid="chord-strip"
      className="relative h-[52px] shrink-0 overflow-hidden"
      onWheel={(e) => {
        view.current.follow = false;
        view.current.x += e.deltaX || e.deltaY;
      }}
    >
      {shown ? (
        <div ref={row} className="flex h-full will-change-transform" style={{ gap: GAP }}>
          {tiles.map((t, k) => {
            const prev = tiles[k - 1];
            const last = prev?.chords[prev.chords.length - 1];
            const repeat = t.chords.length === 1 && !!last && name(last) === name(t.chords[0]!);
            return (
              <Tile
                key={`${t.bar}-${t.start}`}
                tile={t}
                repeat={repeat}
                name={name}
                onPick={() => seek(t.start + 0.01)}
                onEdit={(rect) => setEditing({ tile: t, rect })}
                setRef={(el) => {
                  els.current[k] = el;
                  if (el && k === view.current.current) el.setAttribute("data-current", "true");
                }}
              />
            );
          })}
        </div>
      ) : (
        <StripPlaceholder />
      )}
      {editing && <ChordEditor tile={editing.tile} anchor={editing.rect} onClose={closeEditor} />}
    </div>
  );
}

function KeyLine({ k, semitones, a4 }: { k: KeyInfo; semitones: number; a4: number }) {
  return (
    <div className="flex items-center gap-2 text-[11.5px] text-fog-400" data-testid="chords-key">
      <span>
        Tonalità <b className="font-semibold text-fog-100">{keyName(k, semitones)}</b>
        {semitones !== 0 && <span className="text-fog-500"> (originale {keyName(k)})</span>}
      </span>
      <span className="text-fog-500">·</span>
      <span>La {formatHz(a4)} Hz</span>
    </div>
  );
}

/** Rerun the recognition (complete or fast), paste/import, back to the recognised chords. */
function ChordTools() {
  const {
    chords,
    grid,
    chordsInfo,
    analysisJob,
    startAnalysis,
    restoreChords,
    setChordImportOpen,
  } = usePlayer();
  const running = !!analysisJob && analysisJob.state !== "errore";
  const [method, setMethod] = useState<"lv-chordia" | "librosa">(
    chordsInfo.method === "librosa" ? "librosa" : "lv-chordia",
  );
  const [confirm, setConfirm] = useState(false);
  const run = () => {
    setConfirm(false);
    void startAnalysis({ beats: !grid, chords: true, method });
  };

  return (
    <div className="flex flex-col gap-3 border-t border-white/6 pt-4">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[12.5px] font-medium text-fog-100">Riconoscimento</span>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-sea-950/70 p-1 ring-1 ring-white/6">
          {(
            [
              ["lv-chordia", "Completo", "Settime, sospesi, rivolti (circa 15 s)"],
              ["librosa", "Rapido", "Solo maggiori e minori (circa 5 s)"],
            ] as const
          ).map(([m, label, hint]) => (
            <button
              key={m}
              type="button"
              title={hint}
              aria-pressed={method === m}
              data-testid={`chords-method-${m}`}
              onClick={() => setMethod(m)}
              className={`rounded-lg px-3 py-1 text-[12px] font-semibold transition ${
                method === m
                  ? "bg-white/12 text-fog-100"
                  : "text-fog-400 hover:bg-white/6 hover:text-fog-100"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {confirm ? (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-sun/10 px-3 py-2 text-[12px] text-sun ring-1 ring-sun/30">
          Le correzioni a mano andranno perse.
          <span className="flex gap-1.5">
            <button type="button" onClick={() => setConfirm(false)} className={actionClass()}>
              No
            </button>
            <button type="button" onClick={run} className={actionClass(true)}>
              Rianalizza
            </button>
          </span>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="chords-reanalyze"
            disabled={running}
            onClick={() => (chordsInfo.edited ? setConfirm(true) : run())}
            className={actionClass(true)}
          >
            <RotateCcw size={13} className={running ? "animate-spin" : ""} />
            {running
              ? (jobNote(analysisJob, "chords") ?? jobNote(analysisJob, "beats"))
              : chords
                ? "Rianalizza gli accordi"
                : "Analizza gli accordi"}
          </button>
          <button
            type="button"
            data-testid="chords-paste"
            disabled={running}
            onClick={() => setChordImportOpen(true)}
            className={actionClass()}
          >
            <ClipboardPaste size={13} /> Incolla o importa
          </button>
          {chordsInfo.canRestore && (
            <button
              type="button"
              data-testid="chords-restore"
              onClick={() => void restoreChords()}
              title="Torna agli accordi riconosciuti dall'app"
              className={actionClass()}
            >
              <Undo2 size={13} />
              {chordsInfo.edited ? "Togli le correzioni" : "Torna ai riconosciuti"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** The "Accordi" panel, shown above the dock (components/Dock.tsx). */
export function ChordsPanel() {
  const { key, songTuningHz, toggleChordsPanel, grid, chordsInfo, chordView, setChordView } =
    usePlayer();
  const { shown: chords, name, semitones } = useChordView();
  const [index, setIndex] = useState(-1);
  const countdown = useRef<HTMLSpanElement>(null);

  useFrame(() => {
    if (!chords) return;
    const pos = engine().position();
    const i = chordIndexAt(chords, pos);
    if (i !== index) setIndex(i); // only when the chord changes
    const next = upcoming(chords, i, 1)[0];
    if (!countdown.current) return;
    if (!next) {
      countdown.current.textContent = "";
    } else if (grid) {
      const beats = beatIndexAt(grid, next.start - 1e-3) - beatIndexAt(grid, pos);
      countdown.current.textContent =
        beats <= 0 ? "adesso" : `tra ${beats} ${beats === 1 ? "battito" : "battiti"}`;
    } else {
      countdown.current.textContent = `tra ${Math.max(0, next.start - pos).toFixed(1)} s`;
    }
  });

  const current = chords && index >= 0 ? (chords[index] ?? null) : null;
  const next = chords ? upcoming(chords, index, 4) : [];
  const diagrams = chordView.diagrams;

  return (
    <div
      role="dialog"
      aria-label="Accordi"
      data-testid="chords-panel"
      className="pointer-events-auto flex max-h-[calc(100vh-230px)] w-[500px] flex-col gap-4 overflow-y-auto rounded-2xl bg-sea-850/95 p-5 shadow-[0_20px_60px_rgba(0,0,0,0.55)] ring-1 ring-white/10 backdrop-blur-xl"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-baseline gap-2">
          <span className="font-display text-[15px] font-bold text-fog-100">Accordi</span>
          {chords && chordsInfo.method && (
            <span className="text-[11px] text-fog-500" data-testid="chords-source">
              {METHOD_LABEL[chordsInfo.method]}
              {chordsInfo.edited ? ", corretti a mano" : ""}
              {chordsInfo.sheetShift !== 0 &&
                ` (testo ${shiftWords(-chordsInfo.sheetShift)} la musica)`}
            </span>
          )}
        </span>
        <button
          type="button"
          onClick={toggleChordsPanel}
          aria-label="Chiudi"
          className="grid h-7 w-7 place-items-center rounded-full text-fog-400 hover:bg-white/6 hover:text-fog-100"
        >
          <X size={15} />
        </button>
      </div>

      {chords ? (
        <div className="flex items-start gap-5">
          <div className="flex shrink-0 flex-col gap-2">
            <span className="text-[10.5px] tracking-[0.16em] text-fog-500 uppercase">Ora</span>
            <span
              data-testid="chord-now"
              className="font-display text-[44px] leading-none font-bold text-lagoon"
            >
              {current ? name(current) : NO_CHORD}
            </span>
            {diagrams && current && current.root !== null && (
              <ChordDiagram chord={transpose(current, semitones)} name={name(current)} />
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">
            <span className="text-[10.5px] tracking-[0.16em] text-fog-500 uppercase">
              Poi <span ref={countdown} className="tracking-normal normal-case" />
            </span>
            <div className="flex items-start gap-1.5" data-testid="chords-next">
              {next.length ? (
                next.map((c, k) => (
                  <div key={`${c.start}`} className="flex flex-col items-center gap-1">
                    <span
                      className={`rounded-lg px-2.5 py-1 font-display font-bold ring-1 ring-white/8 ${
                        k === 0 ? "bg-white/8 text-[18px] text-fog-100" : "text-[15px] text-fog-400"
                      }`}
                    >
                      {name(c)}
                    </span>
                    {diagrams && k < 3 && (
                      <div className={k === 0 ? "" : "opacity-70"} data-testid="next-diagram">
                        <ChordDiagram
                          chord={transpose(c, semitones)}
                          name={name(c)}
                          size={0.62}
                          browse={false}
                        />
                      </div>
                    )}
                  </div>
                ))
              ) : (
                <span className="text-[12px] text-fog-500">fine del brano</span>
              )}
            </div>
          </div>
        </div>
      ) : (
        <p className="text-[12.5px] text-fog-400">
          Gli accordi di questo brano non sono ancora stati calcolati. Avvia il riconoscimento qui
          sotto, oppure incolla gli accordi copiati da un sito.
        </p>
      )}

      {key && <KeyLine k={key} semitones={semitones} a4={songTuningHz} />}

      {chords && (
        <div className="flex flex-col gap-3">
          <Switch
            label="Accordi semplificati"
            hint="solo maggiori e minori (Am7 → Am, G/B → G)"
            on={chordView.simplified}
            onChange={(simplified) => setChordView({ simplified })}
            testId="chords-simplified"
          />
          <Switch
            label="Schemi per chitarra"
            hint="le frecce mostrano altre posizioni"
            on={chordView.diagrams}
            onChange={(d) => setChordView({ diagrams: d })}
            testId="chords-diagrams"
          />
        </div>
      )}

      <ChordTools />

      <p className="text-[11px] leading-snug text-fog-500">
        Sono una traccia per suonare, non uno spartito, e seguono il cambio di tonalità. Un accordo
        sbagliato? Doppio clic sul suo riquadro nella striscia per correggerlo.
      </p>
    </div>
  );
}
