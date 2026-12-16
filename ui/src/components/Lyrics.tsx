// Lyrics panel: the lines scroll with the song, the line being sung in the middle and
// its words lit as they are sung (when their times are known). The current line and
// the words are updated per frame in the DOM, not in React state. Search (LRCLIB, else
// the voice), pasted lyrics and the "earlier / later" correction live here too.
import { ClipboardPaste, Mic, Minus, Plus, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  OFFSET_STEP,
  SOURCE_LABEL,
  formatOffset,
  inPause,
  lineIndexAt,
  looksLikeLrc,
  wordsSung,
  type LyricLine,
} from "../lib/lyrics";
import { useFrame } from "../lib/raf";
import { engine, jobNote, usePlayer } from "../store/player";

const VIEW_H = 232;

function actionClass(primary = false) {
  return `flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium ring-1 transition disabled:pointer-events-none disabled:opacity-50 ${
    primary
      ? "bg-lagoon/15 text-lagoon ring-lagoon/40 hover:bg-lagoon/25"
      : "bg-white/4 text-fog-300 ring-white/8 hover:bg-white/8 hover:text-fog-100"
  }`;
}

function Line({
  line,
  k,
  onPick,
  big,
}: {
  line: LyricLine;
  k: number;
  onPick: () => void;
  big: boolean;
}) {
  return (
    <button
      type="button"
      data-line={k}
      data-testid="lyrics-line"
      onClick={onPick}
      title="Vai a questa riga"
      className={`group block w-full rounded-lg text-left font-display font-semibold text-fog-500 transition-colors hover:bg-white/4 data-[current=true]:text-fog-100 data-[pause=true]:text-fog-400 ${
        big
          ? "px-4 py-2.5 text-[clamp(22px,2.6vw,38px)] leading-tight data-[current=true]:drop-shadow-[0_0_18px_rgba(156,242,251,0.25)]"
          : "px-3 py-1.5 text-[18px] leading-snug"
      } ${line.guess ? "italic" : ""}`}
    >
      {line.words?.length
        ? line.words.map((w, j) => (
            <span key={j} data-word className="transition-colors data-[sung=true]:text-lagoon">
              {j > 0 && !w.glue ? " " : ""}
              {w.text}
            </span>
          ))
        : line.text}
    </button>
  );
}

/**
 * The lines, scrolling so that the line being sung stays in the middle. `big`: the palco
 * (playlist playback), filling the height of its parent with larger text.
 */
export function LyricsView({ big = false }: { big?: boolean }) {
  const lyrics = usePlayer((s) => s.lyrics)!;
  const seek = usePlayer((s) => s.seek);
  const box = useRef<HTMLDivElement>(null);
  const col = useRef<HTMLDivElement>(null);
  const view = useRef({ y: 0, current: -2, sung: -1 });
  const { lines, offset } = lyrics;

  useFrame(() => {
    const v = view.current;
    if (!box.current || !col.current) return;
    const pos = engine().position();
    const i = lineIndexAt(lines, pos, offset);
    const els = col.current.children;
    if (i !== v.current) {
      const old = els[v.current] as HTMLElement | undefined;
      old?.removeAttribute("data-current");
      old?.removeAttribute("data-pause");
      old?.querySelectorAll("[data-word]").forEach((w) => w.removeAttribute("data-sung"));
      (els[i] as HTMLElement | undefined)?.setAttribute("data-current", "true");
      v.current = i;
      v.sung = -1;
    }
    const el = els[Math.max(0, i)] as HTMLElement | undefined;
    if (i >= 0 && el) {
      if (inPause(lines, i, pos, offset)) el.setAttribute("data-pause", "true");
      else el.removeAttribute("data-pause");
      const n = wordsSung(lines[i]!, pos, offset);
      if (n !== v.sung) {
        el.querySelectorAll("[data-word]").forEach((w, j) => {
          if (j < n) w.setAttribute("data-sung", "true");
          else w.removeAttribute("data-sung");
        });
        v.sung = n;
      }
    }
    if (!el) return;
    const target = el.offsetTop + el.offsetHeight / 2 - box.current.clientHeight / 2;
    v.y += Math.abs(target - v.y) < 0.5 ? target - v.y : (target - v.y) * 0.15;
    col.current.style.transform = `translateY(${-v.y}px)`;
  });

  return (
    <div
      ref={box}
      data-testid="lyrics-view"
      style={{ height: big ? "100%" : VIEW_H }}
      className="relative overflow-hidden [mask-image:linear-gradient(transparent,black_22%,black_78%,transparent)]"
    >
      <div ref={col} className="will-change-transform">
        {lines.map((line, k) => (
          <Line
            key={`${k}-${line.start}`}
            line={line}
            k={k}
            big={big}
            onPick={() => seek(Math.max(0, line.start + offset))}
          />
        ))}
      </div>
    </div>
  );
}

function OffsetControl() {
  const lyrics = usePlayer((s) => s.lyrics)!;
  const setLyricsOffset = usePlayer((s) => s.setLyricsOffset);
  const button =
    "grid h-7 w-7 place-items-center rounded-lg bg-white/5 text-fog-300 ring-1 ring-white/8 hover:bg-white/10 hover:text-fog-100";
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex flex-col">
        <span className="text-[12.5px] font-medium text-fog-100">Tempi del testo</span>
        <span className="text-[11px] text-fog-500">se le righe arrivano prima o dopo il canto</span>
      </span>
      <span className="flex items-center gap-1.5">
        <button
          type="button"
          className={button}
          data-testid="lyrics-earlier"
          title="Testo prima (le righe si accendono in anticipo)"
          aria-label="Testo prima"
          onClick={() => setLyricsOffset(lyrics.offset - OFFSET_STEP)}
        >
          <Minus size={13} />
        </button>
        <span
          className="tabular w-[64px] text-center text-[12.5px] text-fog-100"
          data-testid="lyrics-offset"
        >
          {formatOffset(lyrics.offset)}
        </span>
        <button
          type="button"
          className={button}
          data-testid="lyrics-later"
          title="Testo dopo (le righe si accendono più tardi)"
          aria-label="Testo dopo"
          onClick={() => setLyricsOffset(lyrics.offset + OFFSET_STEP)}
        >
          <Plus size={13} />
        </button>
        {lyrics.offset !== 0 && (
          <button
            type="button"
            onClick={() => setLyricsOffset(0)}
            className="ml-1 text-[11px] text-fog-400 hover:text-fog-100"
          >
            azzera
          </button>
        )}
      </span>
    </div>
  );
}

/** Artist and title (editable, saved in the song) and the ways to get the lyrics. */
function SearchForm({ onDone }: { onDone?: () => void }) {
  const { song, analysisJob, findLyrics, editSongMeta, setLyricsImportOpen } = usePlayer();
  const [artist, setArtist] = useState(song?.artist ?? "");
  const [title, setTitle] = useState(song?.title ?? "");
  const running = !!analysisJob && analysisJob.state !== "errore";
  const field =
    "h-9 min-w-0 flex-1 rounded-lg bg-sea-950/70 px-3 text-[13px] text-fog-100 ring-1 ring-white/8 outline-none focus:ring-lagoon/60";

  const find = async (voice: boolean) => {
    if (song && (artist.trim() !== song.artist || title.trim() !== song.title))
      await editSongMeta({ artist: artist.trim(), title: title.trim() });
    onDone?.();
    await findLyrics({ artist: artist.trim(), title: title.trim(), voice });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <input
          className={field}
          value={artist}
          onChange={(e) => setArtist(e.target.value)}
          placeholder="Artista"
          aria-label="Artista"
          data-testid="lyrics-artist"
        />
        <input
          className={field}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Titolo"
          aria-label="Titolo"
          data-testid="lyrics-title"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={running || !title.trim()}
          onClick={() => void find(false)}
          data-testid="lyrics-find"
          className={actionClass(true)}
        >
          <Search size={13} /> Trova il testo
        </button>
        <button
          type="button"
          disabled={running}
          onClick={() => void find(true)}
          data-testid="lyrics-voice"
          title="Non cerca online: ascolta la traccia della voce e scrive quello che sente"
          className={actionClass()}
        >
          <Mic size={13} /> Trascrivi dalla voce
        </button>
        <button
          type="button"
          disabled={running}
          onClick={() => setLyricsImportOpen(true)}
          data-testid="lyrics-paste"
          className={actionClass()}
        >
          <ClipboardPaste size={13} /> Incolla testo
        </button>
      </div>
      <p className="text-[11px] leading-snug text-fog-500">
        Si cerca su LRCLIB (online, gratis) per artista, titolo e durata. Se non c&apos;è un testo
        già sincronizzato, i tempi si prendono dalla voce: la prima volta si scarica il modello
        (circa 460 MB), poi funziona anche senza internet.
      </p>
    </div>
  );
}

/** The "Testi" panel, shown above the dock (components/Dock.tsx). */
export function LyricsPanel() {
  const { lyrics, analysisJob, toggleLyricsPanel } = usePlayer();
  const [searching, setSearching] = useState(false);
  const note = jobNote(analysisJob, "lyrics");
  const running = !!analysisJob?.lyrics && analysisJob.state !== "errore";
  const has = !!lyrics && lyrics.lines.length > 0;

  return (
    <div
      role="dialog"
      aria-label="Testi"
      data-testid="lyrics-panel"
      className="pointer-events-auto flex max-h-[calc(100vh-230px)] w-[560px] flex-col gap-4 overflow-y-auto rounded-2xl bg-sea-850/95 p-5 shadow-[0_20px_60px_rgba(0,0,0,0.55)] ring-1 ring-white/10 backdrop-blur-xl"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-baseline gap-2">
          <span className="font-display text-[15px] font-bold text-fog-100">Testo</span>
          {lyrics && (
            <span className="text-[11px] text-fog-500" data-testid="lyrics-source">
              {lyrics.instrumental ? "brano strumentale" : SOURCE_LABEL[lyrics.source]}
            </span>
          )}
        </span>
        <button
          type="button"
          onClick={toggleLyricsPanel}
          aria-label="Chiudi"
          className="grid h-7 w-7 place-items-center rounded-full text-fog-400 hover:bg-white/6 hover:text-fog-100"
        >
          <X size={15} />
        </button>
      </div>

      {running && (
        <div className="text-[12.5px] text-lagoon" data-testid="lyrics-progress">
          {note}
        </div>
      )}

      {has ? (
        <>
          <LyricsView />
          {lyrics.match !== undefined && lyrics.match < 0.4 && (
            <p className="text-[11.5px] text-sun">
              Molte parole del testo non si sentono nella voce: i tempi possono essere imprecisi. Le
              righe in corsivo sono stimate.
            </p>
          )}
          <OffsetControl />
          {searching ? (
            <div className="border-t border-white/6 pt-4">
              <SearchForm onDone={() => setSearching(false)} />
            </div>
          ) : (
            <div className="flex flex-wrap gap-2 border-t border-white/6 pt-4">
              <button
                type="button"
                disabled={running}
                onClick={() => setSearching(true)}
                data-testid="lyrics-search-again"
                className={actionClass()}
              >
                <Search size={13} /> Cerca di nuovo o incolla
              </button>
            </div>
          )}
        </>
      ) : (
        !running && (
          <>
            <p className="text-[12.5px] text-fog-400">
              {lyrics?.instrumental
                ? "Secondo LRCLIB questo brano è strumentale. Se invece è cantato, trascrivi la voce o incolla il testo."
                : "Il testo di questo brano non è ancora stato cercato."}
            </p>
            <SearchForm />
          </>
        )
      )}
    </div>
  );
}

/** "Incolla testo": plain lyrics (times from the voice) or LRC (times included). */
export function LyricsImportDialog() {
  const { lyricsImportOpen, setLyricsImportOpen, importLyrics } = usePlayer();
  const [text, setText] = useState("");
  const close = () => setLyricsImportOpen(false);

  useEffect(() => {
    if (!lyricsImportOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setLyricsImportOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lyricsImportOpen, setLyricsImportOpen]);

  if (!lyricsImportOpen) return null;
  const lrc = looksLikeLrc(text);
  const lines = text.split("\n").filter((l) => l.trim()).length;

  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-sea-950/70 backdrop-blur-sm"
      onPointerDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        role="dialog"
        aria-label="Incolla testo"
        data-testid="lyrics-import"
        className="flex max-h-[90vh] w-[620px] flex-col gap-4 rounded-2xl bg-sea-850 p-6 shadow-[0_20px_60px_rgba(0,0,0,0.6)] ring-1 ring-white/10"
      >
        <div className="flex items-center justify-between">
          <span className="font-display text-[16px] font-bold text-fog-100">Incolla testo</span>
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
          Incolla il testo copiato da un sito: l&apos;app lo sistema sulla voce del brano. Se hai un
          testo con i tempi (formato LRC, righe come «[01:02.30] parole»), si usano i suoi tempi.
        </p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          data-testid="lyrics-import-text"
          spellCheck={false}
          className="h-[260px] resize-none rounded-xl bg-sea-950/70 p-3 text-[13px] leading-relaxed text-fog-100 ring-1 ring-white/8 outline-none focus:ring-lagoon/60"
        />
        <div className="text-[12px] text-fog-400" data-testid="lyrics-import-kind">
          {!text.trim()
            ? "Il tipo di testo comparirà qui."
            : lrc
              ? "Testo con i tempi (LRC): si usa così com'è."
              : `${lines} righe di testo: i tempi si prendono dalla voce (circa 15 secondi).`}
        </div>
        <div className="flex justify-end gap-2 border-t border-white/6 pt-4">
          <button
            type="button"
            onClick={close}
            className="h-9 rounded-lg px-4 text-[12.5px] text-fog-300 hover:bg-white/6"
          >
            Annulla
          </button>
          <button
            type="button"
            disabled={!text.trim()}
            data-testid="lyrics-import-apply"
            onClick={() => {
              void importLyrics(text);
              close();
            }}
            className="h-9 rounded-lg bg-lagoon px-4 text-[12.5px] font-semibold text-sea-900 hover:bg-lagoon/90 disabled:opacity-40"
          >
            Usa questo testo
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
