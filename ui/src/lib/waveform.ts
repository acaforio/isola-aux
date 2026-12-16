// Waveform drawing helpers (canvas 2D). Peaks are 0..255 per bin (sqrt curve), `rate` bins/s.

/** Max of the bins covering [t0, t1). */
export function peakIn(peaks: ArrayLike<number>, rate: number, t0: number, t1: number): number {
  const a = Math.max(0, Math.floor(t0 * rate));
  const b = Math.min(peaks.length, Math.max(a + 1, Math.ceil(t1 * rate)));
  let m = 0;
  for (let i = a; i < b; i++) {
    const v = peaks[i]!;
    if (v > m) m = v;
  }
  return m / 255;
}

export interface LaneStyle {
  color: string;
  glow: string;
  audible: boolean;
  bright: boolean;
}

export const BAR_PITCH = 3; // css px between bars
const BAR_WIDTH = 2;

/** Mirrored bar waveform inside the box (css px; ctx already scaled by dpr). */
export function drawBars(
  ctx: CanvasRenderingContext2D,
  peaks: ArrayLike<number>,
  rate: number,
  box: { x: number; y: number; w: number; h: number },
  view: { scrollSec: number; pxPerSec: number; duration: number },
  style: LaneStyle,
): void {
  const mid = box.y + box.h / 2;
  const amp = box.h / 2 - 6;
  const grad = ctx.createLinearGradient(0, box.y, 0, box.y + box.h);
  if (style.audible) {
    grad.addColorStop(0, style.color);
    grad.addColorStop(0.5, style.bright ? style.glow : style.color);
    grad.addColorStop(1, style.color);
  } else {
    grad.addColorStop(0, "#334656");
    grad.addColorStop(1, "#334656");
  }
  ctx.fillStyle = grad;
  ctx.globalAlpha = style.bright ? 1 : style.audible ? 0.38 : 0.5;
  if (style.bright && style.audible) {
    ctx.shadowColor = style.color;
    ctx.shadowBlur = 8;
  }
  const step = BAR_PITCH / view.pxPerSec;
  const endX = Math.min(box.w, (view.duration - view.scrollSec) * view.pxPerSec);
  ctx.beginPath();
  for (let x = 0; x < endX; x += BAR_PITCH) {
    const t0 = view.scrollSec + x / view.pxPerSec;
    const v = peakIn(peaks, rate, t0, t0 + step);
    const h = Math.max(0.75, v * amp);
    ctx.roundRect(box.x + x, mid - h, BAR_WIDTH, h * 2, 1);
  }
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
}

/** Sets canvas backing size for the device pixel ratio; returns the 2D context. */
export function fitCanvas(c: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D {
  const dpr = window.devicePixelRatio || 1;
  const W = Math.max(1, Math.round(w * dpr));
  const H = Math.max(1, Math.round(h * dpr));
  if (c.width !== W || c.height !== H) {
    c.width = W;
    c.height = H;
  }
  c.style.width = `${w}px`;
  c.style.height = `${h}px`;
  const ctx = c.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}
