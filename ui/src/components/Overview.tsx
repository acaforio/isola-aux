// Whole-song overview: the five stems blended like light, the visible window and
// the playhead. Click to jump, drag the window to scroll.
import { useEffect, useRef } from "react";
import { useFrame } from "../lib/raf";
import { STEMS } from "../lib/stems";
import { fitCanvas, peakIn } from "../lib/waveform";
import { engine, usePlayer } from "../store/player";
import { useSize, useView } from "./Timeline";

export function Overview({ timelineWidth }: { timelineWidth: number }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(box);
  const { peaks, duration, seek, setScroll } = usePlayer();
  const { pps, scroll, zoomed } = useView(timelineWidth);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !peaks || w === 0) return;
    const ctx = fitCanvas(c, w, h);
    ctx.clearRect(0, 0, w, h);
    const data = peaks.tracks.original;
    if (!data) return;
    // the full mix as one shape, tinted with the colours of the five islands
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    STEMS.forEach((s, i) => grad.addColorStop(i / (STEMS.length - 1), s.color));
    const mid = h / 2;
    const step = 2;
    ctx.beginPath();
    ctx.moveTo(0, mid);
    for (let x = 0; x <= w; x += step) {
      const t0 = (x / w) * duration;
      const v = peakIn(data, peaks.rate, t0, t0 + (step / w) * duration);
      ctx.lineTo(x, mid - Math.max(0.5, v * (mid - 4)));
    }
    for (let x = w; x >= 0; x -= step) {
      const t0 = (x / w) * duration;
      const v = peakIn(data, peaks.rate, t0, t0 + (step / w) * duration);
      ctx.lineTo(x, mid + Math.max(0.5, v * (mid - 4)));
    }
    ctx.closePath();
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = grad;
    ctx.shadowColor = "rgba(178,76,242,0.5)";
    ctx.shadowBlur = 10;
    ctx.fill();
    ctx.shadowBlur = 0;
    // darker core for depth
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = "#0c141b";
    ctx.fillRect(0, mid - 0.5, w, 1);
    ctx.globalAlpha = 1;
  }, [peaks, duration, w, h]);

  useFrame(() => {
    if (!head.current || duration === 0) return;
    head.current.style.transform = `translateX(${(engine().position() / duration) * w}px)`;
  });

  const winX = duration ? (scroll / duration) * w : 0;
  const winW = duration ? Math.min(w, (timelineWidth / pps / duration) * w) : w;

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !duration) return;
    const r = box.current!.getBoundingClientRect();
    const t = ((e.clientX - r.left) / r.width) * duration;
    const view = timelineWidth / pps;
    const onWindow = zoomed && e.clientX - r.left >= winX && e.clientX - r.left <= winX + winW;
    if (!onWindow) {
      seek(t);
      if (zoomed) setScroll(t - view / 2);
      return;
    }
    // drag the visible window
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const start = scroll;
    const move = (ev: PointerEvent) =>
      setScroll(start + ((ev.clientX - startX) / r.width) * duration);
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  return (
    <div
      ref={box}
      className="relative h-full w-full cursor-pointer overflow-hidden rounded-xl bg-sea-950/60 ring-1 ring-white/6"
      onPointerDown={onPointerDown}
      title="Panoramica del brano: clic per spostarti"
    >
      <canvas ref={canvas} className="absolute inset-0" />
      {zoomed && (
        <div
          className="absolute inset-y-0 cursor-grab rounded-lg border border-white/50 bg-white/[0.06] shadow-[0_0_14px_rgba(255,255,255,0.15)] active:cursor-grabbing"
          style={{ left: winX, width: Math.max(6, winW) }}
        />
      )}
      <div
        ref={head}
        className="pointer-events-none absolute inset-y-0 left-0 w-[2px] bg-white shadow-[0_0_8px_white]"
      />
    </div>
  );
}
