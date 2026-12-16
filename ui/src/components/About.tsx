import { ChevronDown, ExternalLink, Scale, ShieldCheck } from "lucide-react";
import { useState } from "react";
import licenze from "../assets/licenze.json";
import { appVersion, bridge } from "../lib/api";
import { Logo, Wordmark } from "./Brand";
import { Modal } from "./LibraryDialogs";
import { TermsBody } from "./Terms";
import { TERMS_TITLE } from "../lib/terms";

export const AUTHOR = "Alessandro Caforio";

interface Component {
  name: string;
  version?: string;
  license: string;
  url?: string;
  note?: string;
}
const groups = licenze.groups as { title: string; items: Component[] }[];
const total = groups.reduce((n, g) => n + g.items.length, 0);

/** "Informazioni su Isola Aux": name, version, author, license, third-party components. */
export function About({ onClose }: { onClose(): void }) {
  const [showComponents, setShowComponents] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  return (
    <Modal title="Informazioni" label="about" onClose={onClose} width={520}>
      <div className="flex flex-col items-center gap-3 pt-1 text-center">
        <Logo className="h-[96px] w-[96px]" />
        <h2 aria-label="Isola Aux" data-testid="about-nome">
          <Wordmark className="text-[26px] text-fog-100" />
        </h2>
        <div className="text-[13px] text-fog-400">
          Versione{" "}
          <span data-testid="about-versione" className="font-semibold text-fog-100 tabular-nums">
            {appVersion()}
          </span>
        </div>
        <p className="max-w-[380px] text-[13px] text-fog-300">
          Per studiare e suonare sui brani: separa gli strumenti, cambia tempo e tonalità, mostra
          metronomo, accordi e testi sincronizzati.
        </p>
      </div>

      <div className="flex flex-col gap-2 rounded-xl bg-white/4 p-4 text-[13px] ring-1 ring-white/6">
        <div className="flex items-center justify-between gap-3">
          <span className="text-fog-400">Autore</span>
          <button
            type="button"
            data-testid="about-autore"
            onClick={() => void bridge()?.openAuthorPage()}
            title="Apri il profilo LinkedIn nel browser"
            className="flex items-center gap-1.5 font-semibold text-lagoon hover:underline"
          >
            {AUTHOR}
            <ExternalLink size={13} />
          </button>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-fog-400">Licenza</span>
          <span data-testid="about-licenza" className="flex items-center gap-1.5 text-fog-100">
            <Scale size={13} className="text-fog-400" />
            Apache 2.0
          </span>
        </div>
        <p className="text-[12px] leading-relaxed text-fog-500">
          Software libero: puoi usarlo, copiarlo e modificarlo secondo la licenza Apache 2.0 (file
          LICENSE.txt e NOTICE.txt nella cartella del programma). © 2026 {AUTHOR}.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <button
          type="button"
          data-testid="about-condizioni-apri"
          aria-expanded={showTerms}
          onClick={() => setShowTerms((v) => !v)}
          className="flex items-center justify-between rounded-lg px-1 py-1 text-[13px] font-semibold text-fog-300 hover:text-fog-100"
        >
          <span className="flex items-center gap-1.5">
            <ShieldCheck size={14} className="text-lagoon" />
            {TERMS_TITLE}
          </span>
          <ChevronDown
            size={15}
            className={`transition-transform ${showTerms ? "rotate-180" : ""}`}
          />
        </button>
        {showTerms && (
          <div
            data-testid="about-condizioni"
            className="max-h-[260px] overflow-y-auto rounded-xl bg-sea-900/60 px-4 py-3 ring-1 ring-white/6"
          >
            <TermsBody compact />
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-col gap-2">
        <button
          type="button"
          data-testid="about-componenti-apri"
          aria-expanded={showComponents}
          onClick={() => setShowComponents((v) => !v)}
          className="flex items-center justify-between rounded-lg px-1 py-1 text-[13px] font-semibold text-fog-300 hover:text-fog-100"
        >
          Componenti di terzi ({total})
          <ChevronDown
            size={15}
            className={`transition-transform ${showComponents ? "rotate-180" : ""}`}
          />
        </button>
        {showComponents && (
          <div
            data-testid="about-componenti"
            className="max-h-[260px] overflow-y-auto rounded-xl bg-sea-900/60 px-4 py-3 text-[12px] ring-1 ring-white/6"
          >
            <p className="mb-2 text-fog-500">
              Isola Aux usa questi programmi e librerie gratuiti, ciascuno con la sua licenza. I
              testi completi sono in LICENZE-TERZI.txt. FFmpeg è un programma separato con licenza
              LGPL 2.1, compilato da noi (i sorgenti sono allegati a ogni versione): la licenza
              Apache 2.0 vale solo per il codice di Isola Aux.
            </p>
            {groups.map((g) => (
              <section key={g.title} className="mb-3 last:mb-0">
                <h3 className="mb-1 text-[11px] font-semibold tracking-wide text-fog-400 uppercase">
                  {g.title}
                </h3>
                <ul>
                  {g.items.map((c) => (
                    <li
                      key={c.name}
                      title={c.note}
                      className="flex justify-between gap-3 border-b border-white/4 py-[3px] last:border-0"
                    >
                      <span className="truncate text-fog-300">
                        <span>{c.name}</span>
                        {c.version && <span className="text-fog-500"> {c.version}</span>}
                      </span>
                      <span className="shrink-0 text-fog-400">{c.license}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
