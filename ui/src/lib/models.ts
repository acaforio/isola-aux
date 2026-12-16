import type { AppConfig, Job, ModelInfo, ModelKey, ModelsStatus } from "./api";

/** What each model is for, in the user's words. */
export const MODEL_INFO: Record<ModelKey, { title: string; hint: string }> = {
  separazione: {
    title: "Separazione degli strumenti",
    hint: "Divide il brano in voce, batteria, basso, chitarra e altro",
  },
  battute: { title: "Battute e tempo", hint: "Righello delle battute, BPM e metronomo" },
  testi: {
    title: "Trascrizione della voce",
    hint: "Ricava il testo dalla voce quando non si trova online",
  },
};

/** localStorage: the first-start download was already offered (done, skipped or left
 * running in the background); from then on it is only in Impostazioni. */
export const OFFERED_KEY = "isola.modelli.proposti";

/** Offer the download at start: packaged app (not development), models missing, not
 * offered before, or a download still running (e.g. the app was reloaded). */
export function shouldOffer(
  mode: AppConfig["mode"] | undefined,
  status: ModelsStatus,
  offered: boolean,
): boolean {
  if (!mode || mode === "dev") return false;
  if (status.job) return !offered;
  return status.missing_bytes > 0 && !offered;
}

export type ModelState = "pronto" | "in corso" | "in attesa";

/** Per model: on disk, being downloaded (the first missing one while the job runs), waiting. */
export function modelStates(models: ModelInfo[], running: boolean): Record<string, ModelState> {
  let current = running;
  return Object.fromEntries(
    models.map((m) => {
      if (m.present) return [m.key, "pronto"];
      const st: ModelState = current ? "in corso" : "in attesa";
      current = false;
      return [m.key, st];
    }),
  );
}

export const isActive = (job: Job | null | undefined): boolean =>
  !!job && (job.state === "in_coda" || job.state === "in_corso");

/** Seconds left, from the first sample seen and the latest one; null while too early. */
export function remainingSeconds(
  first: { t: number; p: number },
  now: { t: number; p: number },
): number | null {
  const dp = now.p - first.p;
  const dt = now.t - first.t;
  if (dp < 0.01 || dt < 2) return null;
  return Math.max(0, ((1 - now.p) * dt) / dp);
}

export function formatRemaining(s: number | null): string {
  if (s === null) return "in calcolo";
  if (s < 60) return "meno di un minuto";
  const min = Math.round(s / 60);
  return min === 1 ? "circa 1 minuto" : `circa ${min} minuti`;
}
