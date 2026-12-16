import { CircleAlert, CircleCheck, Circle, Download, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { api, appConfig, type Job, type ModelsStatus } from "../lib/api";
import { formatBytes } from "../lib/folders";
import {
  formatRemaining,
  isActive,
  MODEL_INFO,
  modelStates,
  OFFERED_KEY,
  remainingSeconds,
  shouldOffer,
} from "../lib/models";
import { useLibrary } from "../store/library";
import { usePlayer } from "../store/player";
import { Logo } from "./Brand";

/** The "Scarico i modelli AI" screen: opened at the first start or from Impostazioni. */
export const useModelSetup = create<{
  open: boolean;
  /** Opened by itself at the first start (else from Impostazioni). */
  firstStart: boolean;
  show(firstStart?: boolean): void;
  hide(): void;
}>((set) => ({
  open: false,
  firstStart: false,
  show: (firstStart = false) => set({ open: true, firstStart }),
  hide: () => set({ open: false }),
}));

/** At start (packaged app): offers the download once, right after the folders. */
export async function offerModels(): Promise<void> {
  try {
    const st = await api.models();
    if (shouldOffer(appConfig()?.mode, st, !!localStorage.getItem(OFFERED_KEY)))
      useModelSetup.getState().show(true);
  } catch {
    /* backend not answering: the models are still downloaded when first needed */
  }
}

const markOffered = () => localStorage.setItem(OFFERED_KEY, "1");

/** The models' status, refreshed whenever the download job moves to another model. */
function useModelsStatus(jobStep: string | undefined, jobState: string | undefined) {
  const [status, setStatus] = useState<ModelsStatus | null>(null);
  useEffect(() => {
    let alive = true;
    void api.models().then((s) => alive && setStatus(s));
    return () => {
      alive = false;
    };
  }, [jobStep, jobState]);
  return status;
}

function ModelList({ status, running }: { status: ModelsStatus; running: boolean }) {
  const states = modelStates(status.models, running);
  return (
    <div className="flex flex-col divide-y divide-white/6 rounded-xl bg-white/3 ring-1 ring-white/6">
      {status.models.map((m) => {
        const st = states[m.key];
        return (
          <div
            key={m.key}
            data-testid={`modello-${m.key}`}
            data-stato={st}
            className="flex items-center gap-3 px-4 py-3"
          >
            {st === "pronto" ? (
              <CircleCheck size={18} className="shrink-0 text-lagoon" />
            ) : st === "in corso" ? (
              <LoaderCircle size={18} className="shrink-0 animate-spin text-lagoon" />
            ) : (
              <Circle size={18} className="shrink-0 text-fog-600" />
            )}
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold text-fog-100">
                {MODEL_INFO[m.key]?.title ?? m.label}
              </div>
              <div className="text-[11.5px] text-fog-500">{MODEL_INFO[m.key]?.hint}</div>
            </div>
            <div className="tabular shrink-0 text-right text-[11.5px] text-fog-400">
              {formatBytes(m.size)}
              <div className={st === "pronto" ? "text-lagoon" : "text-fog-500"}>
                {st === "pronto" ? "Pronto" : st === "in corso" ? "Scarico…" : "Da scaricare"}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Full-screen download of every missing model, with one progress bar. */
export function ModelSetup() {
  const open = useModelSetup((s) => s.open);
  return open ? <ModelSetupScreen /> : null;
}

function ModelSetupScreen() {
  const hide = useModelSetup((s) => s.hide);
  const firstStart = useModelSetup((s) => s.firstStart);
  const toast = usePlayer((s) => s.toast);
  const [jobId, setJobId] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const job: Job | undefined = useLibrary((s) => s.jobs.find((j) => j.id === jobId));
  const status = useModelsStatus(job?.step, job?.state);
  // bytes to download when the screen opened, and the first progress sample (time left)
  const total = useRef<number | null>(null);
  const first = useRef<{ t: number; p: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const start = async () => {
    setStartError(null);
    first.current = null;
    total.current = null;
    try {
      const st = await api.models();
      if (st.missing_bytes === 0 && !st.job) {
        setJobId(null);
        return;
      }
      total.current = st.missing_bytes;
      const j = st.job ?? (await api.downloadModels());
      useLibrary.getState().upsertJob(j);
      setJobId(j.id);
    } catch (e) {
      setStartError((e as Error).message);
    }
  };

  useEffect(() => {
    void start();
  }, []);

  // a clock for the time left
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const running = isActive(job);
  const p = job?.progress ?? 0;
  if (running && job?.state === "in_corso" && first.current === null)
    first.current = { t: Date.now() / 1000, p };
  const left = first.current ? remainingSeconds(first.current, { t: now / 1000, p }) : null;
  const done = job?.state === "completato" || (!running && !!status && status.missing_bytes === 0);
  const failed = job?.state === "errore" ? (job.error ?? "Errore sconosciuto") : startError;
  const cancelled = job?.state === "annullato";
  const totalBytes = total.current ?? status?.missing_bytes ?? 0;
  const allBytes = status?.models.reduce((s, m) => s + m.size, 0) ?? 0;

  const later = (message?: string) => {
    markOffered();
    hide();
    if (message) toast(message);
  };
  const cancel = async () => {
    if (job && running) await useLibrary.getState().cancel(job.id);
    later(
      "Download annullato: ogni modello si scaricherà quando serve, oppure da Impostazioni → Modelli AI.",
    );
  };

  return (
    <div className="aurora drag fixed inset-0 z-[60] grid place-items-center overflow-y-auto py-10">
      <div
        data-testid="modelli"
        className="no-drag fade-up flex w-[640px] flex-col gap-5 rounded-3xl bg-sea-850/95 p-8 shadow-[0_20px_60px_rgba(0,0,0,0.6)] ring-1 ring-white/10"
      >
        <div className="flex items-center gap-4">
          <Logo className="h-[64px] w-[64px]" />
          <div>
            <div className="text-[13px] text-fog-400">
              {firstStart ? "Ultimo passo" : "Impostazioni"}
            </div>
            <div className="font-display text-[22px] font-semibold text-fog-100">
              Scarico i modelli AI
            </div>
          </div>
        </div>
        <p className="text-[13.5px] leading-relaxed text-fog-300">
          Sono i "cervelli" che separano gli strumenti, trovano le battute e trascrivono la voce. Si
          scaricano <b className="text-fog-100">una volta sola</b>
          {allBytes > 0 && ` (${formatBytes(allBytes)} in tutto)`}: dopo, Isola Aux funziona anche
          senza internet.
        </p>

        {status && <ModelList status={status} running={running} />}
        <div className="text-[11.5px] text-fog-500">
          Gli accordi usano un modello già incluso nel programma.
        </div>

        {running && (
          <div className="flex flex-col gap-2" data-testid="modelli-avanzamento">
            <div className="flex items-baseline justify-between text-[13px] text-fog-300">
              <span>
                {job?.state === "in_coda"
                  ? "In attesa che finisca un'altra elaborazione…"
                  : `${formatBytes(p * totalBytes)} di ${formatBytes(totalBytes)}`}
              </span>
              <span className="tabular font-semibold text-fog-100" data-testid="modelli-percento">
                {Math.round(p * 100)}%
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-white/8">
              <div
                className="h-full rounded-full bg-lagoon transition-[width] duration-500"
                style={{ width: `${Math.max(1, p * 100)}%` }}
              />
            </div>
            <div className="text-[11.5px] text-fog-500">
              {job?.state === "in_corso" && `Tempo rimanente: ${formatRemaining(left)}. `}
              Puoi continuare a usare l'app mentre scarica.
            </div>
          </div>
        )}

        {done && (
          <div
            data-testid="modelli-pronti"
            className="flex items-center gap-2 rounded-xl bg-lagoon/10 px-4 py-3 text-[13px] text-lagoon ring-1 ring-lagoon/30"
          >
            <CircleCheck size={16} className="shrink-0" />
            Tutto pronto: da ora Isola Aux funziona anche senza internet.
          </div>
        )}

        {failed && !running && (
          <div
            data-testid="modelli-errore"
            className="flex items-start gap-2 rounded-xl bg-coral/10 px-4 py-3 text-[12.5px] text-coral ring-1 ring-coral/30"
          >
            <CircleAlert size={15} className="mt-0.5 shrink-0" />
            <span>{failed}</span>
          </div>
        )}
        {cancelled && !running && (
          <div className="text-[12.5px] text-fog-400">Download annullato.</div>
        )}

        <div className="flex justify-end gap-2">
          {running && (
            <>
              <button
                type="button"
                data-testid="modelli-annulla"
                onClick={() => void cancel()}
                className="rounded-xl px-4 py-2.5 text-[13px] font-medium text-fog-300 hover:bg-white/6 hover:text-fog-100"
              >
                Annulla
              </button>
              <button
                type="button"
                data-testid="modelli-sottofondo"
                onClick={() => later()}
                className="rounded-xl bg-lagoon/90 px-5 py-2.5 text-[13.5px] font-semibold text-sea-900 hover:bg-lagoon"
              >
                Continua in sottofondo
              </button>
            </>
          )}
          {!running && !done && (
            <>
              <button
                type="button"
                data-testid="modelli-dopo"
                onClick={() =>
                  later(
                    "Ogni modello si scaricherà quando serve, oppure da Impostazioni → Modelli AI.",
                  )
                }
                className="rounded-xl px-4 py-2.5 text-[13px] font-medium text-fog-300 hover:bg-white/6 hover:text-fog-100"
              >
                Più tardi
              </button>
              <button
                type="button"
                data-testid="modelli-riprova"
                onClick={() => void start()}
                className="rounded-xl bg-lagoon/90 px-5 py-2.5 text-[13.5px] font-semibold text-sea-900 hover:bg-lagoon"
              >
                {failed ? "Riprova" : "Scarica"}
              </button>
            </>
          )}
          {done && (
            <button
              type="button"
              data-testid="modelli-inizia"
              onClick={() => later()}
              className="rounded-xl bg-lagoon/90 px-6 py-2.5 text-[13.5px] font-semibold text-sea-900 hover:bg-lagoon"
            >
              Inizia
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Impostazioni -> Modelli AI: what is on disk, and the download of the missing ones. */
export function ModelsSection({ onDownload }: { onDownload(): void }) {
  const running = useLibrary((s) => s.jobs.find((j) => j.kind === "modelli" && isActive(j)));
  const status = useModelsStatus(running?.step, running?.state);
  if (!status) return null;
  return (
    <div className="flex flex-col gap-3" data-testid="impostazioni-modelli">
      <div className="text-[12px] font-semibold tracking-wide text-fog-400 uppercase">
        Modelli AI
      </div>
      <ModelList status={status} running={!!running} />
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11.5px] text-fog-500">
          {status.missing_bytes > 0
            ? "I modelli mancanti si scaricano anche da soli quando servono (serve internet)."
            : "Tutti i modelli sono scaricati: Isola Aux funziona anche senza internet."}
        </span>
        {(status.missing_bytes > 0 || running) && (
          <button
            type="button"
            data-testid="modelli-scarica-tutti"
            onClick={onDownload}
            className="flex shrink-0 items-center gap-1.5 rounded-xl bg-lagoon/90 px-4 py-2 text-[13px] font-semibold text-sea-900 hover:bg-lagoon"
          >
            <Download size={14} />
            {running
              ? `Download in corso: ${Math.round(running.progress * 100)}%`
              : `Scarica i modelli mancanti (${formatBytes(status.missing_bytes)})`}
          </button>
        )}
      </div>
    </div>
  );
}
