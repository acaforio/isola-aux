// Manual correction of the chord of a bar (double click or right click on a tile of the
// strip): root, type and bass, on the whole bar or on one half. Everything is shown in
// the shifted key (what the user plays) and stored back in the song's key.
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  EDITOR_QUALITIES,
  NO_CHORD,
  QUALITIES,
  chordIndexAt,
  chordName,
  noteNames,
  pc,
  replaceRange,
  type BarTile,
  type Chord,
  type Quality,
} from "../lib/chords";
import type { BeatGrid } from "../lib/metronome";
import { usePlayer } from "../store/player";

type Scope = "bar" | "first" | "second";

/** Time splitting a bar in two halves: the middle beat, else the middle time. */
export function halfOf(tile: Pick<BarTile, "start" | "end">, grid: BeatGrid | null): number {
  if (grid) {
    const inside = grid.times.filter((t) => t >= tile.start - 1e-3 && t < tile.end - 1e-3);
    if (inside.length >= 2) return inside[Math.floor(inside.length / 2)]!;
  }
  return (tile.start + tile.end) / 2;
}

export function ChordEditor({
  tile,
  anchor,
  onClose,
}: {
  tile: BarTile;
  anchor: DOMRect;
  onClose: () => void;
}) {
  const { chords, key, semitones, grid, saveChords } = usePlayer();
  const box = useRef<HTMLDivElement>(null);
  const mid = halfOf(tile, grid);
  const canSplit = mid > tile.start + 0.05 && mid < tile.end - 0.05;
  const [scope, setScope] = useState<Scope>("bar");
  const range: [number, number] =
    scope === "first"
      ? [tile.start, mid]
      : scope === "second"
        ? [mid, tile.end]
        : [tile.start, tile.end];

  // the chord now at the start of the range, shown in the shifted key
  const at = chords?.[Math.max(0, chordIndexAt(chords, range[0] + 1e-3))];
  const shift = (n: number | null | undefined) =>
    n === null || n === undefined ? null : pc(n + semitones);
  const [root, setRoot] = useState<number | null>(shift(at?.root));
  const [quality, setQuality] = useState<Quality>(at?.quality ?? "maj");
  const [bass, setBass] = useState<number | null>(shift(at?.bass));
  const pick = (s: Scope) => {
    setScope(s);
    const t = s === "second" ? mid : tile.start;
    const c = chords?.[Math.max(0, chordIndexAt(chords, t + 1e-3))];
    setRoot(shift(c?.root));
    setQuality(c?.quality ?? "maj");
    setBass(shift(c?.bass));
  };

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const names = noteNames(key, semitones);
  // back to the song's key
  const unshift = (n: number | null) => (n === null ? null : pc(n - semitones));
  const chord: Chord =
    root === null
      ? { root: null, quality: null, bass: null }
      : {
          root: unshift(root),
          quality,
          bass: bass === null || bass === root ? null : unshift(bass),
        };
  const preview = chordName(chord, key, semitones);

  const apply = () => {
    if (!chords) return;
    void saveChords(replaceRange(chords, range[0], range[1], chord));
    onClose();
  };

  const left = Math.min(Math.max(8, anchor.left - 40), window.innerWidth - 348);
  const chip = (on: boolean) =>
    `rounded-lg py-1.5 text-[12.5px] font-semibold transition ${
      on ? "bg-lagoon/20 text-lagoon ring-1 ring-lagoon/50" : "text-fog-300 hover:bg-white/8"
    }`;

  return createPortal(
    <div
      ref={box}
      role="dialog"
      aria-label="Correggi accordo"
      data-testid="chord-editor"
      style={{ left, top: anchor.bottom + 8 }}
      className="fixed z-50 flex w-[340px] flex-col gap-3 rounded-2xl bg-sea-850/97 p-4 shadow-[0_20px_60px_rgba(0,0,0,0.6)] ring-1 ring-white/10 backdrop-blur-xl"
    >
      <div className="flex items-center justify-between">
        <span className="font-display text-[14px] font-bold text-fog-100">
          {tile.bar ? `Battuta ${tile.bar}` : "Inizio"}: correggi l'accordo
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Chiudi"
          className="grid h-6 w-6 place-items-center rounded-full text-fog-400 hover:bg-white/6 hover:text-fog-100"
        >
          <X size={14} />
        </button>
      </div>

      {canSplit && (
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-sea-950/70 p-1 ring-1 ring-white/6">
          {(
            [
              ["bar", "Tutta"],
              ["first", "1ª metà"],
              ["second", "2ª metà"],
            ] as const
          ).map(([s, label]) => (
            <button
              key={s}
              type="button"
              aria-pressed={scope === s}
              onClick={() => pick(s)}
              className={chip(scope === s)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] text-fog-500">Nota</span>
        <div className="grid grid-cols-6 gap-1">
          {names.map((n, i) => (
            <button
              key={n}
              type="button"
              aria-pressed={root === i}
              data-testid={`editor-root-${n}`}
              onClick={() => setRoot(i)}
              className={chip(root === i)}
            >
              {n}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-pressed={root === null}
          onClick={() => setRoot(null)}
          title="Nessun accordo (pausa, solo batteria o voce)"
          className={chip(root === null)}
        >
          {NO_CHORD} nessun accordo
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] text-fog-500">Tipo</span>
          <select
            value={quality}
            disabled={root === null}
            data-testid="editor-quality"
            onChange={(e) => setQuality(e.target.value as Quality)}
            className="h-9 rounded-lg bg-sea-950/70 px-2 text-[12.5px] text-fog-100 ring-1 ring-white/8 outline-none focus:ring-lagoon/60 disabled:opacity-40"
          >
            {EDITOR_QUALITIES.map((q) => (
              <option key={q} value={q} className="bg-sea-900">
                {QUALITIES[q].suffix ? `${QUALITIES[q].suffix} · ` : ""}
                {QUALITIES[q].label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] text-fog-500">Basso diverso</span>
          <select
            value={bass ?? ""}
            disabled={root === null}
            data-testid="editor-bass"
            onChange={(e) => setBass(e.target.value === "" ? null : Number(e.target.value))}
            className="h-9 rounded-lg bg-sea-950/70 px-2 text-[12.5px] text-fog-100 ring-1 ring-white/8 outline-none focus:ring-lagoon/60 disabled:opacity-40"
          >
            <option value="" className="bg-sea-900">
              nessuno
            </option>
            {names.map((n, i) => (
              <option key={n} value={i} className="bg-sea-900">
                /{n}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-white/6 pt-3">
        <span
          data-testid="editor-preview"
          className="font-display text-[24px] leading-none font-bold text-lagoon"
        >
          {preview}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg px-3 text-[12.5px] text-fog-300 hover:bg-white/6"
          >
            Annulla
          </button>
          <button
            type="button"
            data-testid="editor-apply"
            onClick={apply}
            className="h-9 rounded-lg bg-lagoon px-4 text-[12.5px] font-semibold text-sea-900 hover:bg-lagoon/90"
          >
            Applica
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
