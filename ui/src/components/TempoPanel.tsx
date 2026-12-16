// "Tempo e tonalità": pill in the transport + popover with tempo, key shift and tuning.
// With the analysis the tempo reads in BPM, the key by name (Ebm -> Em) and "Originale"
// tuning is the song's measured A4.
import { Gauge, Minus, Plus, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { keyName } from "../lib/chords";
import {
  TEMPO_MAX,
  TEMPO_MIN,
  TEMPO_PRESETS,
  formatHz,
  formatSemitones,
  formatTempo,
  pitchShort,
  tuningCents,
} from "../lib/tempo";
import { usePlayer } from "../store/player";

function Stepper({
  label,
  value,
  onMinus,
  onPlus,
  minusDisabled,
  plusDisabled,
  testId,
}: {
  label: string;
  value: ReactNode;
  onMinus: () => void;
  onPlus: () => void;
  minusDisabled?: boolean;
  plusDisabled?: boolean;
  testId: string;
}) {
  const btn =
    "grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/5 text-fog-300 ring-1 ring-white/8 transition hover:bg-white/10 hover:text-fog-100 active:scale-95 disabled:pointer-events-none disabled:opacity-30";
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        className={btn}
        onClick={onMinus}
        disabled={minusDisabled}
        aria-label={`${label}: meno`}
        title={`${label}: meno`}
      >
        <Minus size={16} />
      </button>
      <div
        data-testid={testId}
        className="tabular flex h-9 flex-1 items-center justify-center rounded-lg bg-sea-950/70 font-display text-[15px] font-semibold text-fog-100 ring-1 ring-white/6"
      >
        {value}
      </div>
      <button
        type="button"
        className={btn}
        onClick={onPlus}
        disabled={plusDisabled}
        aria-label={`${label}: più`}
        title={`${label}: più`}
      >
        <Plus size={16} />
      </button>
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`tabular rounded-full px-2.5 py-1 text-[11.5px] font-medium ring-1 transition ${
        active
          ? "bg-lagoon/20 text-lagoon ring-lagoon/40"
          : "text-fog-400 ring-white/8 hover:bg-white/6 hover:text-fog-100"
      }`}
    >
      {children}
    </button>
  );
}

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <span className="text-[12.5px] font-semibold text-fog-100">{title}</span>
        {aside && <span className="text-[11px] text-fog-500">{aside}</span>}
      </div>
      {children}
    </div>
  );
}

function Panel({ onClose }: { onClose: () => void }) {
  const { tempo, semitones, tuningHz, setTempo, setSemitones, setTuning, resetTempoPitch } =
    usePlayer();
  const { key, songTuningHz } = usePlayer();
  const bpm = usePlayer((s) => s.grid?.bpm ?? null);
  const cents = tuningCents(tuningHz, songTuningHz);
  const changed = tempo !== 1 || semitones !== 0 || tuningHz !== songTuningHz;
  const tuningChips = [...new Set([432, 440, 442, songTuningHz])].sort((a, b) => a - b);

  return (
    <div
      role="dialog"
      aria-label="Tempo e tonalità"
      data-testid="tempo-panel"
      className="absolute right-0 bottom-full z-30 mb-4 flex w-[330px] flex-col gap-5 rounded-2xl bg-sea-850/95 p-5 shadow-[0_20px_60px_rgba(0,0,0,0.55)] ring-1 ring-white/10 backdrop-blur-xl"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div className="flex items-center justify-between">
        <span className="font-display text-[15px] font-bold text-fog-100">Tempo e tonalità</span>
        <button
          type="button"
          onClick={resetTempoPitch}
          disabled={!changed}
          className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] text-fog-400 transition hover:bg-white/6 hover:text-fog-100 disabled:opacity-30"
        >
          <RotateCcw size={12} /> Originale
        </button>
      </div>

      <Section
        title="Tempo"
        aside={
          <span data-testid="tempo-percent">
            {bpm
              ? `${Math.round(tempo * 100)}% (originale ${Math.round(bpm)} bpm)`
              : `${Math.round(tempo * 100)}%, senza cambiare il tono`}
          </span>
        }
      >
        <Stepper
          label="Tempo"
          testId="tempo-value"
          value={formatTempo(tempo, bpm)}
          onMinus={() => setTempo(tempo - 0.01)}
          onPlus={() => setTempo(tempo + 0.01)}
          minusDisabled={tempo <= TEMPO_MIN}
          plusDisabled={tempo >= TEMPO_MAX}
        />
        <input
          type="range"
          aria-label="Tempo"
          min={TEMPO_MIN * 100}
          max={TEMPO_MAX * 100}
          step={1}
          value={Math.round(tempo * 100)}
          onChange={(e) => setTempo(Number(e.target.value) / 100)}
          onDoubleClick={() => setTempo(1)}
          className="accent-lagoon"
        />
        <div className="flex flex-wrap gap-1.5">
          {TEMPO_PRESETS.map((p) => (
            <Chip key={p} active={Math.abs(tempo - p) < 0.001} onClick={() => setTempo(p)}>
              {Math.round(p * 100)}%
            </Chip>
          ))}
        </div>
      </Section>

      <div className="h-px bg-white/6" />

      <Section
        title="Tonalità"
        aside={
          key ? (
            <span data-testid="key-change">
              {semitones === 0
                ? `del brano: ${keyName(key)}`
                : `${keyName(key)} → ${keyName(key, semitones)}`}
            </span>
          ) : (
            "la durata non cambia"
          )
        }
      >
        <Stepper
          label="Tonalità"
          testId="pitch-value"
          value={formatSemitones(semitones)}
          onMinus={() => setSemitones(semitones - 1)}
          onPlus={() => setSemitones(semitones + 1)}
          minusDisabled={semitones <= -12}
          plusDisabled={semitones >= 12}
        />
      </Section>

      <Section
        title="Accordatura (La, Hz)"
        aside={
          Math.abs(cents) < 0.05
            ? songTuningHz !== 440
              ? `come il brano (misurato)`
              : "come il brano"
            : `${cents > 0 ? "+" : "−"}${Math.abs(cents).toFixed(1).replace(".", ",")} cent`
        }
      >
        <Stepper
          label="Accordatura"
          testId="tuning-value"
          value={`${formatHz(tuningHz)} Hz`}
          onMinus={() => setTuning(tuningHz - 1)}
          onPlus={() => setTuning(tuningHz + 1)}
        />
        <div className="flex flex-wrap gap-1.5">
          {tuningChips.map((hz) => (
            <Chip key={hz} active={tuningHz === hz} onClick={() => setTuning(hz)}>
              {formatHz(hz)} Hz{hz === songTuningHz && songTuningHz !== 440 ? " (brano)" : ""}
            </Chip>
          ))}
        </div>
      </Section>
    </div>
  );
}

/** Transport pill: shows tempo and key shift, opens the panel. */
export function TempoPill({ disabled }: { disabled?: boolean }) {
  const { tempo, semitones, tuningHz, songTuningHz, key } = usePlayer();
  const bpm = usePlayer((s) => s.grid?.bpm ?? null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const changed = tempo !== 1 || semitones !== 0 || tuningHz !== songTuningHz;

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

  return (
    <div ref={box} className="relative">
      {open && !disabled && <Panel onClose={() => setOpen(false)} />}
      <button
        type="button"
        data-testid="tempo-pill"
        disabled={disabled}
        onClick={() => setOpen(!open)}
        title="Tempo e tonalità"
        className={`flex h-10 items-center gap-2 rounded-xl px-3 whitespace-nowrap text-[13px] ring-1 transition disabled:opacity-40 ${
          changed
            ? "bg-lagoon/12 text-lagoon ring-lagoon/35 hover:bg-lagoon/20"
            : "bg-white/4 text-fog-300 ring-white/8 hover:bg-white/8 hover:text-fog-100"
        } ${open ? "ring-lagoon/60" : ""}`}
      >
        <Gauge size={16} />
        <span className="tabular font-semibold">{formatTempo(tempo, bpm)}</span>
        <span className="opacity-40">/</span>
        {key ? (
          <span className="tabular font-semibold" data-testid="key-pill">
            {keyName(key, semitones)}
            {semitones !== 0 && (
              <span className="ml-1 text-[11px] font-medium opacity-70">
                {pitchShort(semitones)}
              </span>
            )}
          </span>
        ) : (
          <span className="tabular font-semibold">{pitchShort(semitones)}</span>
        )}
      </button>
    </div>
  );
}
