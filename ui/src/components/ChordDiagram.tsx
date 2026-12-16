// Classic guitar chord box: six strings (low E on the left), frets downwards, dots with
// the finger number, barre, X (muted) and O (open) above the nut, starting fret on the side.
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Chord } from "../lib/chords";
import { fretSpan, loadGuitarDb, voicings, type GuitarDb, type Voicing } from "../lib/guitar";

let cached: GuitarDb | null = null;

/** The chord database, loaded on first use. */
export function useGuitarDb(): GuitarDb | null {
  const [db, setDb] = useState<GuitarDb | null>(cached);
  useEffect(() => {
    if (db) return;
    let alive = true;
    void loadGuitarDb().then((d) => {
      cached = d;
      if (alive) setDb(d);
    });
    return () => {
      alive = false;
    };
  }, [db]);
  return db;
}

const STRINGS = 6;

export function Diagram({ v, size = 1 }: { v: Voicing; size?: number }) {
  const frets = fretSpan(v);
  const sx = 14 * size; // string spacing
  const fy = 17 * size; // fret spacing
  const left = 18 * size;
  const top = 16 * size;
  const w = left + sx * (STRINGS - 1) + 10 * size;
  const h = top + fy * frets + 6 * size;
  const x = (s: number) => left + s * sx;
  const y = (f: number) => top + (f - 0.5) * fy;
  const r = 5.6 * size;
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label="Schema per chitarra"
      className="text-fog-100"
    >
      {/* nut, or the starting fret */}
      {v.baseFret <= 1 ? (
        <rect x={x(0)} y={top - 3 * size} width={sx * 5} height={3 * size} fill="currentColor" />
      ) : (
        <text
          x={x(0) - 5 * size}
          y={y(1) + 3.5 * size}
          textAnchor="end"
          fontSize={10 * size}
          className="fill-fog-400"
        >
          {v.baseFret}
        </text>
      )}
      {Array.from({ length: frets + 1 }, (_, f) => (
        <line
          key={`f${f}`}
          x1={x(0)}
          x2={x(5)}
          y1={top + f * fy}
          y2={top + f * fy}
          stroke="currentColor"
          strokeOpacity={0.35}
          strokeWidth={1}
        />
      ))}
      {Array.from({ length: STRINGS }, (_, s) => (
        <line
          key={`s${s}`}
          x1={x(s)}
          x2={x(s)}
          y1={top}
          y2={top + frets * fy}
          stroke="currentColor"
          strokeOpacity={0.55}
          strokeWidth={1}
        />
      ))}
      {v.frets.map((f, s) =>
        f <= 0 ? (
          <text
            key={`o${s}`}
            x={x(s)}
            y={top - 6 * size}
            textAnchor="middle"
            fontSize={9.5 * size}
            className={f < 0 ? "fill-fog-500" : "fill-fog-300"}
          >
            {f < 0 ? "×" : "○"}
          </text>
        ) : null,
      )}
      {v.barres.map((b) => {
        const on = v.frets.map((f, s) => (f >= b ? s : -1)).filter((s) => s >= 0);
        if (on.length < 2) return null;
        const a = Math.min(...on);
        const z = Math.max(...on);
        return (
          <rect
            key={`b${b}`}
            x={x(a) - r}
            y={y(b) - r}
            width={x(z) - x(a) + 2 * r}
            height={2 * r}
            rx={r}
            className="fill-lagoon"
          />
        );
      })}
      {v.frets.map((f, s) =>
        f > 0 ? (
          <g key={`d${s}`}>
            <circle cx={x(s)} cy={y(f)} r={r} className="fill-lagoon" />
            {v.fingers[s] ? (
              <text
                x={x(s)}
                y={y(f) + 3.3 * size}
                textAnchor="middle"
                fontSize={8.5 * size}
                fontWeight={700}
                className="fill-sea-900"
              >
                {v.fingers[s]}
              </text>
            ) : null}
          </g>
        ) : null,
      )}
    </svg>
  );
}

/**
 * Guitar diagram of a chord (already transposed) with arrows to go through its positions.
 * When the database lacks the exact chord, the simple family is shown and marked.
 */
export function ChordDiagram({
  chord,
  name,
  size = 1,
  browse = true,
}: {
  chord: Chord;
  name: string;
  size?: number;
  browse?: boolean;
}) {
  const db = useGuitarDb();
  const [pos, setPos] = useState(0);
  const sig = `${chord.root}-${chord.quality}-${chord.bass ?? ""}`;
  const [shownSig, setShownSig] = useState(sig);
  if (sig !== shownSig) {
    setShownSig(sig);
    setPos(0);
  }
  if (chord.root === null) return null;
  if (!db) return <div className="h-[120px] w-[110px]" />;
  const { shapes, exact } = voicings(db, chord);
  if (!shapes.length) return null;
  const i = Math.min(pos, shapes.length - 1);
  return (
    <div className="flex flex-col items-center gap-0.5" data-testid="chord-diagram">
      <Diagram v={shapes[i]!} size={size} />
      {browse && shapes.length > 1 && (
        <div className="flex items-center gap-1 text-[10.5px] text-fog-500">
          <button
            type="button"
            aria-label={`Posizione precedente di ${name}`}
            onClick={() => setPos((i - 1 + shapes.length) % shapes.length)}
            className="grid h-5 w-5 place-items-center rounded hover:bg-white/8 hover:text-fog-100"
          >
            <ChevronLeft size={12} />
          </button>
          <span className="tabular">
            {i + 1}/{shapes.length}
          </span>
          <button
            type="button"
            aria-label={`Posizione successiva di ${name}`}
            onClick={() => setPos((i + 1) % shapes.length)}
            className="grid h-5 w-5 place-items-center rounded hover:bg-white/8 hover:text-fog-100"
          >
            <ChevronRight size={12} />
          </button>
        </div>
      )}
      {!exact && (
        <span className="text-[10px] text-fog-500" title="Schema semplificato">
          forma semplice
        </span>
      )}
    </div>
  );
}
