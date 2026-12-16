// "Uso consentito e responsabilità": the terms shown at first start (accepted once) and in
// the About window. CONDIZIONI-D-USO.txt must say the same: terms.test.ts compares it with
// termsText().
import type { AppConfig } from "./api";

/** Raise it when the text changes in substance: the user is asked to accept it again. */
export const TERMS_VERSION = "1";
/** localStorage: the version of the terms the user accepted. */
export const TERMS_KEY = "isola.condizioni.accettate";

export const TERMS_TITLE = "Uso consentito e responsabilità";
export const TERMS_INTRO =
  "Isola Aux è un programma gratuito pensato per lo studio musicale personale e non commerciale.";

/** The points of the terms; `link`: this version imports from video links too. */
export function termsPoints(link: boolean): string[] {
  // what goes on the internet: without and (if there is such an extension) with the links
  const internet = [
    "L'app usa internet solo per scaricare i modelli AI e per cercare i testi su LRCLIB " +
      "(inviando artista, titolo e durata).",
  ];
  return [
    "Usalo solo con brani e video che possiedi o che hai il diritto di usare (CD e file " +
      "acquistati, registrazioni tue, brani con licenza libera).",
    `Isola Aux non fornisce né distribuisce musica: sei tu a scegliere i ${
      link ? "file e i link" : "file"
    } da importare, e sei responsabile del rispetto del diritto d'autore e delle condizioni ` +
      "d'uso dei siti da cui provengono.",
    "Non pubblicare, condividere o vendere tracce separate, mix, basi o export ottenuti da " +
      "brani protetti senza il permesso di chi ne ha i diritti.",
    internet[link ? 1 : 0] ?? internet[0]!,
    "Il programma è fornito \"così com'è\", senza garanzie (licenza Apache 2.0). L'autore non " +
      "risponde di danni né dell'uso illecito che altri ne facciano.",
  ];
}

/** The plain text of CONDIZIONI-D-USO.txt. */
export function termsText(link: boolean): string {
  const points = termsPoints(link).map((p) => `- ${p}`);
  return [`Isola Aux - ${TERMS_TITLE}`, "", TERMS_INTRO, "", ...points, ""].join("\n");
}

/** Asked at start of the packaged app (installed or portable) until this version is
 * accepted; never in development. */
export function mustAcceptTerms(
  mode: AppConfig["mode"] | undefined,
  accepted: string | null,
): boolean {
  if (!mode || mode === "dev") return false;
  return accepted !== TERMS_VERSION;
}
