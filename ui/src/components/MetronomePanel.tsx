// Metronome in the transport: on/off button + popover with its settings
// (smart mode, subdivision, volume, sound, accent, track visibility, count-in).
import { ChevronDown, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CLICK_SOUNDS, SUBDIVISIONS, type ClickSound } from "../lib/metronome";
import { CLICK_INDEX, METRONOME, UNITY_FADER, faderToGain, formatDb } from "../lib/stems";
import { jobNote, meters, usePlayer } from "../store/player";
import { Fader } from "./controls";
import { MetronomeIcon } from "./MetronomeIcon";

export function Switch({
  on,
  onChange,
  label,
  hint,
  testId,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
  testId?: string;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4">
      <span className="flex flex-col">
        <span className="text-[12.5px] font-medium text-fog-100">{label}</span>
        {hint && <span className="text-[11px] text-fog-500">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        data-testid={testId}
        onClick={() => onChange(!on)}
        className={`relative h-[22px] w-[40px] shrink-0 rounded-full transition-colors ${
          on ? "bg-lagoon" : "bg-white/12"
        }`}
      >
        <span
          className={`absolute top-[3px] h-4 w-4 rounded-full bg-white shadow transition-[left] ${
            on ? "left-[21px]" : "left-[3px]"
          }`}
        />
      </button>
    </label>
  );
}

function Status() {
  const { grid, analysisJob } = usePlayer();
  if (grid)
    return (
      <span className="tabular" data-testid="metronome-info">
        {Math.round(grid.bpm)} bpm · {grid.beatsPerBar}/4 · {grid.bars} battute
      </span>
    );
  const note = jobNote(analysisJob, "beats");
  return (
    <span className={analysisJob?.state === "errore" ? "text-coral" : ""}>
      {note ?? "battute da analizzare"}
    </span>
  );
}

function Panel() {
  const { metronome, setMetronome, tracks, setFader, grid, analysisJob, startAnalysis } =
    usePlayer();
  const analysing = analysisJob?.state === "in_coda" || analysisJob?.state === "in_corso";
  const beatsNote = analysing ? jobNote(analysisJob, "beats") : null;
  const track = tracks[CLICK_INDEX]!;

  return (
    <div
      role="dialog"
      aria-label="Metronomo"
      data-testid="metronome-panel"
      className="absolute right-0 bottom-full z-30 mb-4 flex w-[320px] flex-col gap-4 rounded-2xl bg-sea-850/95 p-5 shadow-[0_20px_60px_rgba(0,0,0,0.55)] ring-1 ring-white/10 backdrop-blur-xl"
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-display text-[15px] font-bold text-fog-100">Metronomo</span>
        <span className="text-[11px] text-fog-500">
          <Status />
        </span>
      </div>

      <Switch
        label="Metronomo intelligente"
        hint={
          metronome.smart
            ? "segue i battiti veri del brano, anche se il tempo cambia"
            : `tempo fisso${grid ? ` a ${Math.round(grid.bpm)} bpm` : ""}`
        }
        on={metronome.smart}
        onChange={(smart) => setMetronome({ smart })}
        testId="metronome-smart"
      />

      <div className="flex flex-col gap-2">
        <span className="text-[12.5px] font-medium text-fog-100">Suddivisione</span>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-sea-950/70 p-1 ring-1 ring-white/6">
          {SUBDIVISIONS.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={metronome.subdivision === s}
              onClick={() => setMetronome({ subdivision: s })}
              title={
                s === 0.5
                  ? "Un colpo ogni due battiti"
                  : s === 1
                    ? "Un colpo per battito"
                    : "Due colpi per battito (ottavi)"
              }
              className={`tabular rounded-lg py-1.5 text-[12.5px] font-semibold transition ${
                metronome.subdivision === s
                  ? "bg-white/12 text-fog-100"
                  : "text-fog-400 hover:bg-white/6 hover:text-fog-100"
              }`}
            >
              {s === 0.5 ? "0.5x" : `${s}x`}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between">
          <span className="text-[12.5px] font-medium text-fog-100">Volume metronomo</span>
          <span className="tabular text-[11px] text-fog-500">
            {formatDb(faderToGain(track.fader))} dB
          </span>
        </div>
        <Fader
          label="Volume metronomo"
          value={track.fader}
          unity={UNITY_FADER}
          color={METRONOME.color}
          onChange={(v) => setFader(CLICK_INDEX, v)}
          level={() => meters.stems[CLICK_INDEX] ?? 0}
        />
      </div>

      <label className="flex flex-col gap-2">
        <span className="text-[12.5px] font-medium text-fog-100">Suono</span>
        <select
          value={metronome.sound}
          onChange={(e) => setMetronome({ sound: e.target.value as ClickSound })}
          data-testid="metronome-sound"
          className="h-9 rounded-lg bg-sea-950/70 px-3 text-[13px] text-fog-100 ring-1 ring-white/8 outline-none focus:ring-lagoon/60"
        >
          {CLICK_SOUNDS.map((s) => (
            <option key={s.id} value={s.id} className="bg-sea-900">
              {s.label}
            </option>
          ))}
        </select>
      </label>

      <div className="flex flex-col gap-3 border-t border-white/6 pt-4">
        <Switch
          label="Accento sonoro sulle battute"
          hint="colpo più forte sul primo battito"
          on={metronome.accent}
          onChange={(accent) => setMetronome({ accent })}
        />
        <Switch
          label="Conteggio prima di partire"
          hint="una battuta di colpi prima del brano"
          on={metronome.countIn}
          onChange={(countIn) => setMetronome({ countIn })}
          testId="metronome-countin"
        />
        <Switch
          label="Mostra la traccia del metronomo"
          on={metronome.showTrack}
          onChange={(showTrack) => setMetronome({ showTrack })}
        />
      </div>

      <button
        type="button"
        data-testid="metronome-reanalyze"
        disabled={analysing}
        onClick={() => void startAnalysis({ beats: true, chords: false })}
        title="Riconosce battiti e battute di questo brano (circa 15 secondi)"
        className="flex h-9 items-center justify-center gap-2 rounded-lg bg-white/5 text-[12.5px] font-medium text-fog-300 ring-1 ring-white/8 transition hover:bg-white/10 hover:text-fog-100 disabled:pointer-events-none disabled:opacity-50"
      >
        <RotateCcw size={13} className={analysing ? "animate-spin" : ""} />
        {analysing
          ? (beatsNote ?? "Analisi in corso…")
          : grid
            ? "Rifai l'analisi delle battute"
            : "Analizza le battute"}
      </button>
    </div>
  );
}

/** Split button: the icon switches the metronome on/off, the arrow opens the settings. */
export function MetronomeButton({ disabled }: { disabled?: boolean }) {
  const { tracks, grid, toggleMetronome } = usePlayer();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const on = !!grid && !tracks[CLICK_INDEX]!.muted;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const base =
    "flex h-10 items-center ring-1 transition disabled:pointer-events-none disabled:opacity-40";
  const tone = on
    ? "bg-lagoon/12 text-lagoon ring-lagoon/35 hover:bg-lagoon/20"
    : "bg-white/4 text-fog-300 ring-white/8 hover:bg-white/8 hover:text-fog-100";

  return (
    <div ref={box} className="relative flex">
      {open && !disabled && <Panel />}
      <button
        type="button"
        data-testid="metronome"
        aria-pressed={on}
        disabled={disabled}
        onClick={toggleMetronome}
        title={
          grid
            ? `Metronomo ${on ? "acceso" : "spento"} (M)`
            : "Metronomo: disponibile dopo l'analisi delle battute"
        }
        className={`${base} ${tone} rounded-l-xl px-2.5`}
      >
        <MetronomeIcon size={18} />
      </button>
      <button
        type="button"
        data-testid="metronome-menu"
        disabled={disabled}
        onClick={() => setOpen(!open)}
        title="Impostazioni del metronomo"
        aria-expanded={open}
        className={`${base} ${tone} -ml-px rounded-r-xl px-1.5 ${open ? "ring-lagoon/60" : ""}`}
      >
        <ChevronDown size={14} />
      </button>
    </div>
  );
}
