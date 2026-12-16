// "Incolla o importa accordi": chords copied from any chord site (text with the chords
// above the words, [Am] or Do Re Mi) are aligned to the song by the backend; a .lab file
// (start end chord, e.g. from the free Isophonics/Billboard datasets or Chordino) is used
// as it is.
import { FileUp, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { usePlayer } from "../store/player";

export function ChordImportDialog() {
  const { chordImportOpen, setChordImportOpen, importChordsText, importChordsLab, chordsInfo } =
    usePlayer();
  const [text, setText] = useState("");
  const [found, setFound] = useState<string[] | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const close = () => setChordImportOpen(false);

  // live preview of the chords found in the pasted text
  useEffect(() => {
    if (!text.trim()) {
      setFound(null);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      api
        .parseChords(text)
        .then((r) => alive && setFound(r.chords))
        .catch(() => alive && setFound([]));
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [text]);

  useEffect(() => {
    if (!chordImportOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setChordImportOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chordImportOpen, setChordImportOpen]);

  if (!chordImportOpen) return null;

  const align = () => {
    void importChordsText(text);
    close();
  };
  const fromFile = async (f: File | undefined) => {
    if (!f) return;
    const content = await f.text();
    void importChordsLab(content);
    close();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-sea-950/70 backdrop-blur-sm"
      onPointerDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        role="dialog"
        aria-label="Incolla o importa accordi"
        data-testid="chord-import"
        className="flex max-h-[90vh] w-[620px] flex-col gap-4 rounded-2xl bg-sea-850 p-6 shadow-[0_20px_60px_rgba(0,0,0,0.6)] ring-1 ring-white/10"
      >
        <div className="flex items-center justify-between">
          <span className="font-display text-[16px] font-bold text-fog-100">
            Incolla o importa accordi
          </span>
          <button
            type="button"
            onClick={close}
            aria-label="Chiudi"
            className="grid h-7 w-7 place-items-center rounded-full text-fog-400 hover:bg-white/6 hover:text-fog-100"
          >
            <X size={15} />
          </button>
        </div>

        <p className="text-[12.5px] leading-relaxed text-fog-400">
          Copia gli accordi da un sito (il testo con gli accordi sopra le parole, anche nella forma
          [Am] o Do Re Mi) e incollali qui. L&apos;app li sistema sulla musica: si usano solo gli
          accordi del testo, nell&apos;ordine in cui compaiono.
        </p>

        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          data-testid="chord-import-text"
          placeholder={"Am        F\nAvevo un sogno nel cassetto\nC         G\n…"}
          spellCheck={false}
          className="h-[240px] resize-none rounded-xl bg-sea-950/70 p-3 font-mono text-[12.5px] leading-relaxed text-fog-100 ring-1 ring-white/8 outline-none focus:ring-lagoon/60"
        />

        <div className="min-h-[38px] text-[12px] text-fog-400" data-testid="chord-import-found">
          {found === null ? (
            "Gli accordi trovati compariranno qui."
          ) : found.length === 0 ? (
            <span className="text-coral">Non trovo accordi in questo testo.</span>
          ) : (
            <>
              <b className="text-fog-100">{found.length} accordi trovati:</b>{" "}
              <span className="font-display font-semibold text-fog-300">
                {found.slice(0, 48).join("  ")}
                {found.length > 48 ? "  …" : ""}
              </span>
            </>
          )}
        </div>

        <p className="text-[11.5px] text-fog-500">
          Se il testo è scritto per chitarra accordata più bassa o con il capotasto, l&apos;app lo
          sposta da sola nella tonalità del brano.
          {chordsInfo.edited && (
            <span className="text-sun">
              {" "}
              Le correzioni a mano di questo brano saranno sostituite.
            </span>
          )}
        </p>

        <div className="flex items-center justify-between gap-3 border-t border-white/6 pt-4">
          <div className="flex flex-col">
            <button
              type="button"
              onClick={() => file.current?.click()}
              title="File di testo con una riga per accordo: inizio fine accordo (secondi)"
              className="flex h-9 items-center gap-2 rounded-lg px-3 text-[12.5px] text-fog-300 ring-1 ring-white/8 hover:bg-white/6 hover:text-fog-100"
            >
              <FileUp size={14} /> Importa file .lab
            </button>
            <span className="mt-1 text-[10.5px] text-fog-500">
              accordi con i tempi (Isophonics, Billboard, Chordino)
            </span>
            <input
              ref={file}
              type="file"
              accept=".lab,.txt"
              className="hidden"
              data-testid="chord-import-file"
              onChange={(e) => void fromFile(e.target.files?.[0])}
            />
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={close}
              className="h-9 rounded-lg px-4 text-[12.5px] text-fog-300 hover:bg-white/6"
            >
              Annulla
            </button>
            <button
              type="button"
              disabled={!found?.length}
              onClick={align}
              data-testid="chord-import-align"
              className="h-9 rounded-lg bg-lagoon px-4 text-[12.5px] font-semibold text-sea-900 hover:bg-lagoon/90 disabled:opacity-40"
            >
              Sistema sul brano
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
