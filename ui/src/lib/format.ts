/** 83.4 -> "1:23.4" (tenths optional). */
export function formatTime(seconds: number, tenths = false): string {
  const s = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  if (tenths) {
    const t = Math.floor(rest * 10) / 10;
    return `${m}:${t.toFixed(1).padStart(4, "0")}`;
  }
  return `${m}:${String(Math.floor(rest)).padStart(2, "0")}`;
}

/** Ruler spacing (seconds) so labels stay at least `minPx` apart. */
export function rulerStep(pxPerSecond: number, minPx = 70): number {
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  for (const s of steps) if (s * pxPerSecond >= minPx) return s;
  return 600;
}

export const JOB_STEP_LABEL: Record<string, string> = {
  download: "Download del video",
  importazione: "Importazione",
  separazione: "Separazione delle tracce",
  "forme d'onda": "Forme d'onda",
  battute: "Battute e tempo",
  accordi: "Accordi",
  testo: "Testo",
};
