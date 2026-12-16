// Ruler + stem lanes + metronome lane + playhead. Waveforms are pre-rendered in two
// layers (dim and bright); every frame only composites them around the playhead.
// With the beat analysis the ruler counts bars and the grid follows them.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatTime, rulerStep } from "../lib/format";
import { useFrame } from "../lib/raf";
import {
  KIND_ACCENT,
  KIND_SUB,
  barLabelEvery,
  barLines,
  clickEvents,
  type BeatGrid,
} from "../lib/metronome";
import { CLICK_INDEX, TRACKS } from "../lib/stems";
import { normalizeLoop, type LoopRegion } from "../lib/tempo";
import { drawBars, fitCanvas } from "../lib/waveform";
import { engine, jobNote, usePlayer } from "../store/player";

export const RULER_H = 34;

export function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const r = e!.contentRect;
      setSize({ w: Math.floor(r.width), h: Math.floor(r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** Effective zoom: null in the store means "fit the whole song". */
export function useView(width: number) {
  const { pxPerSec, scrollSec, duration } = usePlayer();
  const fit = duration > 0 && width > 0 ? width / duration : 10;
  const pps = pxPerSec ?? fit;
  const maxScroll = Math.max(0, duration - width / pps);
  return {
    pps,
    scroll: pxPerSec === null ? 0 : Math.min(scrollSec, maxScroll),
    fit,
    zoomed: pxPerSec !== null,
  };
}

export function Timeline() {
  const box = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(box);
  const lanesH = Math.max(0, h - RULER_H);
  const { peaks, tracks, duration, playing, setScroll, setZoom, seek, loop, loopOn, setLoop } =
    usePlayer();
  const { grid, metronome, analysisJob } = usePlayer();
  // loop region being dragged on the ruler (committed on release)
  const [preview, setPreview] = useState<LoopRegion | null>(null);
  const shownLoop = preview ?? loop;
  const { pps, scroll, zoomed } = useView(w);

  const rulerRef = useRef<HTMLCanvasElement>(null);
  const lanesRef = useRef<HTMLCanvasElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const layers = useRef<{ dim: HTMLCanvasElement; bright: HTMLCanvasElement } | null>(null);
  const lastX = useRef(-1);

  const anySolo = tracks.some((t) => t.solo && !t.empty);
  const audibleKey = tracks
    .map((t) => (!t.empty && !t.muted && (!anySolo || t.solo) ? 1 : 0))
    .join("");
  const emptyKey = tracks.map((t) => (t.empty ? 1 : 0)).join("");
  // lanes shown: every stem, plus the metronome unless hidden
  const lanes = TRACKS.map((_, i) => i).filter((i) => i !== CLICK_INDEX || metronome.showTrack);
  const lanesKey = lanes.join(",");
  const rowH = lanesH / lanes.length;
  const clicks = useMemo(
    () => (grid ? clickEvents(grid, metronome.subdivision, metronome.accent) : null),
    [grid, metronome.subdivision, metronome.accent],
  );
  const bars = useMemo(() => (grid ? barLines(grid) : []), [grid]);
  /** Show every n-th bar number (and grid line) so labels do not overlap. */
  const barEvery = grid ? barLabelEvery((60 / grid.bpm) * grid.beatsPerBar, pps) : 1;
  const clickNote =
    jobNote(analysisJob, "beats") ?? "Metronomo: premi «Analizza il brano» sopra le tracce";

  // ruler
  useEffect(() => {
    const c = rulerRef.current;
    if (!c || w === 0) return;
    const ctx = fitCanvas(c, w, RULER_H);
    ctx.clearRect(0, 0, w, RULER_H);
    if (grid) {
      drawBarRuler(ctx, grid, bars, barEvery, scroll, pps, w);
      return;
    }
    const step = rulerStep(pps);
    const minor = step / (step >= 60 ? 4 : 5);
    ctx.font = "500 10.5px 'Inter Variable', sans-serif";
    ctx.textBaseline = "top";
    // integer tick index: accumulating floats would print 0:03 instead of 0:04
    const perMajor = Math.round(step / minor);
    for (let k = Math.floor(scroll / minor); k * minor <= scroll + w / pps; k++) {
      const t = k * minor;
      const x = Math.round((t - scroll) * pps) + 0.5;
      if (x < 0 || t > duration + 1e-6) continue;
      const major = k % perMajor === 0;
      ctx.fillStyle = major ? "rgba(180,195,209,0.55)" : "rgba(180,195,209,0.18)";
      ctx.fillRect(x, major ? RULER_H - 12 : RULER_H - 6, 1, major ? 12 : 6);
      if (major) {
        ctx.fillStyle = "rgba(180,195,209,0.8)";
        ctx.fillText(formatTime(t), x + 4, 8);
      }
    }
  }, [w, pps, scroll, duration, grid, bars, barEvery]);

  // waveform layers
  useEffect(() => {
    if (!peaks || w === 0 || lanesH === 0) return;
    const make = () => document.createElement("canvas");
    const L = layers.current ?? { dim: make(), bright: make() };
    layers.current = L;
    const view = { scrollSec: scroll, pxPerSec: pps, duration };
    const step = rulerStep(pps);
    for (const bright of [false, true]) {
      const ctx = fitCanvas(bright ? L.bright : L.dim, w, lanesH);
      ctx.clearRect(0, 0, w, lanesH);
      lanes.forEach((i, lane) => {
        const s = TRACKS[i]!;
        const y = lane * rowH;
        const audible = audibleKey[i] === "1";
        const empty = emptyKey[i] === "1";
        if (!bright) {
          // island-shaped lane background
          const g = ctx.createLinearGradient(0, y, 0, y + rowH);
          g.addColorStop(0, audible ? `${s.color}12` : "rgba(255,255,255,0.015)");
          g.addColorStop(1, audible ? `${s.color}05` : "rgba(255,255,255,0.01)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.roundRect(2, y + 4, w - 4, rowH - 8, 14);
          ctx.fill();
          ctx.strokeStyle = audible ? `${s.color}26` : "rgba(255,255,255,0.05)";
          ctx.lineWidth = 1;
          ctx.stroke();
          // grid: bars when known, otherwise time
          ctx.fillStyle = "rgba(255,255,255,0.035)";
          if (grid) {
            for (const b of bars) {
              if ((b.bar - 1) % barEvery !== 0) continue;
              const x = Math.round((b.time - scroll) * pps);
              if (x >= 0 && x <= w) ctx.fillRect(x, y + 8, 1, rowH - 16);
            }
          } else {
            for (let t = Math.ceil(scroll / step) * step; t < scroll + w / pps; t += step) {
              ctx.fillRect(Math.round((t - scroll) * pps), y + 8, 1, rowH - 16);
            }
          }
        }
        if (i === CLICK_INDEX && clicks) {
          drawClicks(ctx, clicks, { y, h: rowH, w }, scroll, pps, s.glow, audible, bright);
          return;
        }
        if (empty) {
          if (!bright) {
            ctx.setLineDash([2, 6]);
            ctx.strokeStyle = "rgba(142,162,180,0.25)";
            ctx.beginPath();
            ctx.moveTo(16, y + rowH / 2);
            ctx.lineTo(w - 16, y + rowH / 2);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = "rgba(142,162,180,0.6)";
            ctx.font = "500 12px 'Inter Variable', sans-serif";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            const label = i === CLICK_INDEX ? clickNote : "Traccia quasi vuota in questo brano";
            const tw = ctx.measureText(label).width + 24;
            ctx.fillStyle = "#0f1921";
            ctx.fillRect(w / 2 - tw / 2, y + rowH / 2 - 10, tw, 20);
            ctx.fillStyle = "rgba(142,162,180,0.7)";
            ctx.fillText(label, w / 2, y + rowH / 2);
            ctx.textAlign = "start";
          }
          return;
        }
        const data = peaks.tracks[s.id];
        if (!data) return;
        drawBars(ctx, data, peaks.rate, { x: 0, y: y + 6, w, h: rowH - 12 }, view, {
          color: s.color,
          glow: s.glow,
          audible,
          bright,
        });
      });
    }
    lastX.current = -2; // force a composite
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lanes is encoded in lanesKey
  }, [
    peaks,
    w,
    lanesH,
    rowH,
    pps,
    scroll,
    duration,
    audibleKey,
    emptyKey,
    lanesKey,
    grid,
    bars,
    barEvery,
    clicks,
    clickNote,
  ]);

  // per-frame: composite + playhead + follow
  useFrame(() => {
    const c = lanesRef.current;
    const L = layers.current;
    if (!c || !L || w === 0) return;
    const pos = engine().position();
    const x = (pos - scroll) * pps;
    if (headRef.current) {
      headRef.current.style.transform = `translateX(${x}px)`;
      headRef.current.style.opacity = x < -2 || x > w + 2 ? "0" : "1";
    }
    if (zoomed && playing) {
      const view = w / pps;
      if (pos > scroll + view * 0.92 || pos < scroll) setScroll(Math.max(0, pos - view * 0.08));
    }
    const px = Math.round(x * 2) / 2;
    if (px === lastX.current) return;
    lastX.current = px;
    const ctx = fitCanvas(c, w, lanesH);
    ctx.clearRect(0, 0, w, lanesH);
    ctx.drawImage(L.dim, 0, 0, w, lanesH);
    if (x > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, Math.min(w, x), lanesH);
      ctx.clip();
      ctx.drawImage(L.bright, 0, 0, w, lanesH);
      ctx.restore();
    }
  });

  const timeAt = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    return Math.max(0, Math.min(duration, scroll + (clientX - r.left) / pps));
  };

  /** Which loop handle (A/B) is under the pointer on the ruler, if any. */
  const handleAt = (clientX: number): "a" | "b" | null => {
    if (!loop) return null;
    const left = box.current!.getBoundingClientRect().left;
    const xa = left + (loop.start - scroll) * pps;
    const xb = left + (loop.end - scroll) * pps;
    if (Math.abs(clientX - xb) <= 7) return "b";
    if (Math.abs(clientX - xa) <= 7) return "a";
    return null;
  };
  const inRuler = (clientY: number) => clientY - box.current!.getBoundingClientRect().top < RULER_H;

  // ruler: click = seek, drag = new loop region, drag a handle = move A or B
  const onRulerDown = (e: React.PointerEvent, el: HTMLElement) => {
    const t0 = timeAt(e.clientX);
    const x0 = e.clientX;
    const mode = handleAt(e.clientX) ?? "new";
    let moved = mode !== "new";
    let region = loop;
    const move = (ev: PointerEvent) => {
      const t = timeAt(ev.clientX);
      if (mode === "new") {
        if (!moved && Math.abs(ev.clientX - x0) < 4) return;
        moved = true;
        region = normalizeLoop(t0, t, duration);
      } else if (loop) {
        region =
          (mode === "a"
            ? normalizeLoop(t, loop.end, duration)
            : normalizeLoop(loop.start, t, duration)) ?? region;
      }
      setPreview(region);
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      setPreview(null);
      if (!moved) seek(t0);
      else if (region) setLoop(region, mode === "new" ? true : loopOn);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || duration === 0) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    if (inRuler(e.clientY)) {
      onRulerDown(e, el);
      return;
    }
    seek(timeAt(e.clientX));
    const move = (ev: PointerEvent) => seek(timeAt(ev.clientX));
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  // wheel: Ctrl = zoom around the cursor, otherwise horizontal scroll (when zoomed)
  const wheelState = useMemo(() => ({ pps, scroll, zoomed, w }), [pps, scroll, zoomed, w]);
  const wheelRef = useRef(wheelState);
  wheelRef.current = wheelState;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const s = wheelRef.current;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const ax = e.clientX - r.left;
      if (e.ctrlKey) {
        const factor = Math.pow(1.0015, -e.deltaY);
        setZoom(s.pps * factor, s.scroll + ax / s.pps, ax);
      } else if (s.zoomed) {
        const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        setScroll(s.scroll + d / s.pps);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [setScroll, setZoom]);

  return (
    <div
      ref={box}
      className="relative h-full w-full cursor-text overflow-hidden"
      onPointerDown={onPointerDown}
      onPointerMove={(e) => {
        const el = e.currentTarget as HTMLElement;
        if (e.buttons !== 0) return;
        el.style.cursor = !inRuler(e.clientY) ? "" : handleAt(e.clientX) ? "ew-resize" : "pointer";
      }}
      onDoubleClick={(e) => {
        // double click on the ruler removes the loop region
        if (inRuler(e.clientY) && loop) setLoop(null);
      }}
      data-testid="timeline"
    >
      <canvas ref={rulerRef} className="absolute top-0 left-0" />
      <div
        className="absolute right-0 left-0 border-b border-white/6"
        style={{ top: RULER_H - 1 }}
      />
      <canvas ref={lanesRef} className="absolute left-0" style={{ top: RULER_H }} />
      {shownLoop && (
        <LoopOverlay region={shownLoop} on={loopOn || preview !== null} scroll={scroll} pps={pps} />
      )}
      {/* playhead */}
      <div
        ref={headRef}
        className="pointer-events-none absolute top-0 bottom-0 left-0 will-change-transform"
      >
        <div className="absolute top-0 -left-[6px] h-0 w-0 border-x-[6px] border-t-[9px] border-x-transparent border-t-fog-100 drop-shadow-[0_0_6px_rgba(255,255,255,0.8)]" />
        <div className="absolute top-0 bottom-0 -left-px w-[2px] bg-gradient-to-b from-white via-white/85 to-white/30 shadow-[0_0_12px_rgba(255,255,255,0.55)]" />
      </div>
    </div>
  );
}

/** Loop A-B: band on the ruler with A/B flags, tinted region over the lanes. */
function LoopOverlay({
  region,
  on,
  scroll,
  pps,
}: {
  region: LoopRegion;
  on: boolean;
  scroll: number;
  pps: number;
}) {
  const x = (region.start - scroll) * pps;
  const w = (region.end - region.start) * pps;
  const flag =
    "absolute top-0 flex h-[15px] items-center rounded-b-[5px] px-1.5 font-display text-[10px] font-bold";
  return (
    <div
      className="pointer-events-none absolute top-0 bottom-0"
      style={{ left: x, width: Math.max(1, w) }}
      data-testid="loop-region"
    >
      {/* ruler band */}
      <div
        className={`absolute inset-x-0 top-0 border-x-2 ${on ? "border-sun bg-sun/20" : "border-fog-500/60 bg-white/6"}`}
        style={{ height: RULER_H - 1 }}
      />
      <span
        className={`${flag} -left-[2px] ${on ? "bg-sun text-sea-950" : "bg-fog-500 text-sea-950"}`}
      >
        A
      </span>
      <span
        className={`${flag} -right-[2px] ${on ? "bg-sun text-sea-950" : "bg-fog-500 text-sea-950"}`}
      >
        B
      </span>
      {/* lanes */}
      <div
        className={`absolute inset-x-0 bottom-0 border-x ${on ? "border-sun/50 bg-sun/[0.06]" : "border-fog-500/25 bg-white/[0.015]"}`}
        style={{ top: RULER_H }}
      />
    </div>
  );
}

/** Ruler in bars: numbered downbeats, smaller ticks for the other bars and the beats. */
function drawBarRuler(
  ctx: CanvasRenderingContext2D,
  grid: BeatGrid,
  bars: Array<{ time: number; bar: number }>,
  every: number,
  scroll: number,
  pps: number,
  w: number,
) {
  const end = scroll + w / pps;
  // beats, only when there is room for them
  const beatPx = (60 / grid.bpm) * pps;
  if (beatPx >= 7) {
    ctx.fillStyle = "rgba(180,195,209,0.16)";
    for (let i = 0; i < grid.times.length; i++) {
      const t = grid.times[i]!;
      if (t < scroll || t > end || grid.beatInBar[i] === 0) continue;
      ctx.fillRect(Math.round((t - scroll) * pps), RULER_H - 5, 1, 5);
    }
  }
  ctx.font = "600 10.5px 'Inter Variable', sans-serif";
  ctx.textBaseline = "top";
  for (const b of bars) {
    if (b.time < scroll - 1 || b.time > end) continue;
    const x = Math.round((b.time - scroll) * pps) + 0.5;
    const labelled = (b.bar - 1) % every === 0;
    ctx.fillStyle = labelled ? "rgba(180,195,209,0.6)" : "rgba(180,195,209,0.22)";
    ctx.fillRect(x, labelled ? RULER_H - 13 : RULER_H - 8, 1, labelled ? 13 : 8);
    if (labelled) {
      ctx.fillStyle = "rgba(205,218,229,0.85)";
      ctx.fillText(String(b.bar), x + 4, 7);
    }
  }
}

/** Metronome lane: one tick per click; accents tall, subdivisions short. */
function drawClicks(
  ctx: CanvasRenderingContext2D,
  clicks: { times: Float64Array; kinds: Uint8Array },
  box: { y: number; h: number; w: number },
  scroll: number,
  pps: number,
  color: string,
  audible: boolean,
  bright: boolean,
) {
  const mid = box.y + box.h / 2;
  const full = box.h - 22;
  const end = scroll + box.w / pps;
  // ticks closer than 3 px merge: draw only the accents then
  const n = clicks.times.length;
  const spacing = n > 1 ? (clicks.times[n - 1]! - clicks.times[0]!) / (n - 1) : 1;
  const dense = spacing * pps < 3;
  ctx.fillStyle = color;
  ctx.globalAlpha = bright ? (audible ? 0.95 : 0.45) : audible ? 0.32 : 0.16;
  for (let i = 0; i < clicks.times.length; i++) {
    const t = clicks.times[i]!;
    if (t < scroll || t > end) continue;
    const kind = clicks.kinds[i]!;
    if (dense && kind !== KIND_ACCENT) continue;
    const h = kind === KIND_ACCENT ? full : kind === KIND_SUB ? full * 0.3 : full * 0.6;
    const x = Math.round((t - scroll) * pps);
    ctx.fillRect(x - (kind === KIND_ACCENT ? 1 : 0), mid - h / 2, kind === KIND_ACCENT ? 3 : 2, h);
  }
  ctx.globalAlpha = 1;
}
