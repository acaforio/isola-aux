// "Uso consentito e responsabilità": asked once at first start of the packaged app (before
// the folders and the models) and shown again in the About window. Text in lib/terms.ts.
import { LINK_IMPORT } from "@estensioni/link";
import { ShieldCheck } from "lucide-react";
import { TERMS_INTRO, TERMS_KEY, TERMS_TITLE, TERMS_VERSION, termsPoints } from "../lib/terms";
import { Logo, Wordmark } from "./Brand";

/** The terms: intro and points (with the links only when the link extension is there). */
export function TermsBody({ compact = false }: { compact?: boolean }) {
  return (
    <div
      data-testid="condizioni-testo"
      className={`flex flex-col gap-2 leading-relaxed ${compact ? "text-[12px] text-fog-400" : "text-[13px] text-fog-300"}`}
    >
      <p>{TERMS_INTRO}</p>
      <ul className="flex list-disc flex-col gap-1.5 pl-5 marker:text-lagoon/70">
        {termsPoints(LINK_IMPORT).map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </div>
  );
}

export const acceptTerms = () => localStorage.setItem(TERMS_KEY, TERMS_VERSION);

/** First start: the terms with "Ho capito e accetto" (or close the app). */
export function TermsScreen({ onAccept }: { onAccept(): void }) {
  return (
    <div className="aurora drag grid h-full place-items-center overflow-y-auto py-10">
      <div
        data-testid="condizioni"
        className="no-drag fade-up flex w-[640px] flex-col gap-5 rounded-3xl bg-sea-850/95 p-8 shadow-[0_20px_60px_rgba(0,0,0,0.6)] ring-1 ring-white/10"
      >
        <div className="flex items-center gap-4">
          <Logo className="h-[64px] w-[64px]" />
          <div>
            <div className="text-[13px] text-fog-400">Benvenuto in</div>
            <Wordmark className="text-[24px] text-fog-100" />
          </div>
        </div>
        <h2 className="flex items-center gap-2 text-[16px] font-semibold text-fog-100">
          <ShieldCheck size={18} className="text-lagoon" />
          {TERMS_TITLE}
        </h2>
        <div className="rounded-2xl bg-white/4 p-5 ring-1 ring-white/6">
          <TermsBody />
        </div>
        <p className="text-[12px] text-fog-500">
          Puoi rileggere queste condizioni quando vuoi: clic sul logo in alto a sinistra →
          Informazioni, oppure il file CONDIZIONI-D-USO.txt nella cartella del programma.
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            data-testid="condizioni-esci"
            onClick={() => window.close()}
            className="rounded-xl px-5 py-2.5 text-[13.5px] font-semibold text-fog-400 hover:bg-white/6 hover:text-fog-100"
          >
            Esci
          </button>
          <button
            type="button"
            data-testid="condizioni-accetto"
            onClick={() => {
              acceptTerms();
              onAccept();
            }}
            className="rounded-xl bg-lagoon/90 px-6 py-2.5 text-[13.5px] font-semibold text-sea-900 transition-all hover:bg-lagoon"
          >
            Ho capito e accetto
          </button>
        </div>
      </div>
    </div>
  );
}
