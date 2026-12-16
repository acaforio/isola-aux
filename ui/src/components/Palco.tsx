// "Palco": the playlist playback screen (store/playlist.ts). No waveforms: the queue, the
// lyrics in large type (or the chords when there are no lyrics), a chord bar, a compact
// mixer and the controls. Can go full screen (the title bar hides, Esc leaves).
// Fast values (position, current chord) are written per frame in the DOM.
import {
  ListMusic,
  LoaderCircle,
  Maximize,
  Minimize,
  Minus,
  MessageSquareText,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type SongMeta } from "../lib/api";
import { NO_CHORD, chordIndexAt, keyName, transpose, upcoming } from "../lib/chords";
import { formatTime } from "../lib/format";
import { beatIndexAt } from "../lib/metronome";
import type { RepeatMode } from "../lib/playlist";
import { useFrame } from "../lib/raf";
import { TRACKS, UNITY_FADER } from "../lib/stems";
import { useLibrary } from "../store/library";
import { engine, meters, usePlayer } from "../store/player";
import { usePlaylistPlayer } from "../store/playlist";
import { ChordDiagram } from "./ChordDiagram";
import { useChordView } from "./Chords";
import { Fader, IconButton } from "./controls";
import { CoverArt } from "./CoverArt";
import { LyricsView } from "./Lyrics";
import { MetronomeButton } from "./MetronomePanel";
import { TRACK_ICONS } from "./TrackHeader";

// ---------------------------------------------------------------- full screen
export function useFullscreen(): [boolean, () => void] {
  const [on, setOn] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const f = () => setOn(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", f);
    return () => document.removeEventListener("fullscreenchange", f);
  }, []);
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  };
  return [on, toggle];
}

// ---------------------------------------------------------------- queue
function QueueItem({
  song,
  n,
  current,
  note,
  disabled,
  onPick,
}: {
  song: SongMeta | undefined;
  n: number;
  current: boolean;
  note: ReactNode;
  disabled: boolean;
  onPick(): void;
}) {
  const playing = usePlayer((s) => s.playing);
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={disabled}
      data-testid="coda-brano"
      data-current={current}
      className={`group flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors disabled:opacity-35 ${
        current ? "bg-white/10 ring-1 ring-white/12" : "hover:bg-white/5"
      }`}
    >
      <span className="tabular grid w-5 shrink-0 place-items-center text-[11.5px] text-fog-500">
        {current && playing ? (
          <span className="flex h-3 items-end gap-[2px]" aria-hidden>
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="w-[2px] animate-pulse rounded-full bg-lagoon"
                style={{ height: `${50 + i * 25}%`, animationDelay: `${i * 0.15}s` }}
              />
            ))}
          </span>
        ) : (
          n
        )}
      </span>
      {song ? (
        <CoverArt song={song} size={38} rounded="rounded-lg" />
      ) : (
        <div className="h-[38px] w-[38px] rounded-lg bg-white/5" />
      )}
      <span className="min-w-0 flex-1">
        <span
          className={`block truncate text-[13px] font-semibold ${current ? "text-fog-100" : "text-fog-200"}`}
        >
          {song?.title ?? "Brano eliminato"}
        </span>
        <span className="block truncate text-[11.5px] text-fog-500">
          {note ?? (song?.artist || "Artista sconosciuto")}
        </span>
      </span>
      <span className="tabular shrink-0 text-[11px] text-fog-500">
        {song ? formatTime(song.duration) : ""}
      </span>
    </button>
  );
}

function Queue() {
  const { order, index, upcoming: next, playAt } = usePlaylistPlayer();
  const songs = useLibrary((s) => s.songs);
  const byId = new Map(songs.map((s) => [s.id, s]));
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = list.current?.querySelector("[data-current=true]");
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [index]);
  return (
    <aside className="flex min-h-0 w-[300px] shrink-0 flex-col gap-2">
      <div className="flex items-center gap-2 px-2 text-[10.5px] font-semibold tracking-[0.18em] text-fog-500 uppercase">
        <ListMusic size={14} /> In coda · {order.length}
      </div>
      <div
        ref={list}
        className="flex min-h-0 flex-col gap-0.5 overflow-y-auto pr-1"
        data-testid="coda"
      >
        {order.map((id, i) => {
          const song = byId.get(id);
          const ready = song?.status === "pronto";
          const note =
            next?.songId === id && i !== index ? (
              <span className={next.state === "errore" ? "text-coral" : "text-lagoon"}>
                Prossimo ·{" "}
                {next.state === "pronto"
                  ? "pronto"
                  : next.state === "carico"
                    ? "in caricamento…"
                    : "non caricato"}
              </span>
            ) : !ready ? (
              "non pronto: verrà saltato"
            ) : null;
          return (
            <QueueItem
              key={`${id}-${i}`}
              song={song}
              n={i + 1}
              current={i === index}
              note={note}
              disabled={!ready}
              onPick={() => void playAt(i, true)}
            />
          );
        })}
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------- stage
function NowPlaying({ song }: { song: SongMeta }) {
  const key = usePlayer((s) => s.key);
  const semitones = usePlayer((s) => s.semitones);
  const bpm = usePlayer((s) => s.grid?.bpm ?? null);
  return (
    <div className="flex items-center gap-5">
      <CoverArt song={song} size={92} rounded="rounded-2xl" />
      <div className="min-w-0">
        <div
          className="truncate font-display text-[clamp(24px,2.4vw,36px)] leading-tight font-extrabold text-fog-100"
          data-testid="palco-titolo"
        >
          {song.title}
        </div>
        <div className="mt-1 flex items-center gap-3 text-[14px] text-fog-400">
          <span className="truncate">{song.artist || "Artista sconosciuto"}</span>
          {key && (
            <span className="rounded-md bg-white/6 px-2 py-0.5 text-[12px] font-semibold text-fog-200">
              {keyName(key, semitones)}
            </span>
          )}
          {bpm && <span className="tabular text-[12px]">{Math.round(bpm)} bpm</span>}
        </div>
      </div>
    </div>
  );
}

/** Current chord and the next ones; `big`: the main view when there are no lyrics. */
function StageChords({ big }: { big: boolean }) {
  const { shown: chords, name, semitones } = useChordView();
  const grid = usePlayer((s) => s.grid);
  const diagrams = usePlayer((s) => s.chordView.diagrams);
  const [index, setIndex] = useState(-1);
  const countdown = useRef<HTMLSpanElement>(null);

  useFrame(() => {
    if (!chords) return;
    const pos = engine().position();
    const i = chordIndexAt(chords, pos);
    if (i !== index) setIndex(i);
    const nx = upcoming(chords, i, 1)[0];
    if (!countdown.current) return;
    if (!nx) countdown.current.textContent = "";
    else if (grid) {
      const beats = beatIndexAt(grid, nx.start - 1e-3) - beatIndexAt(grid, pos);
      countdown.current.textContent = beats <= 0 ? "adesso" : `tra ${beats}`;
    } else countdown.current.textContent = `tra ${Math.max(0, nx.start - pos).toFixed(1)} s`;
  });
  if (!chords) return null;
  const current = index >= 0 ? (chords[index] ?? null) : null;
  const next = upcoming(chords, index, big ? 4 : 5);

  if (!big)
    return (
      <div
        className="flex items-center gap-4 rounded-2xl bg-sea-950/55 px-5 py-3 ring-1 ring-white/8 backdrop-blur-md"
        data-testid="palco-accordi"
      >
        <span className="text-[10.5px] tracking-[0.16em] text-fog-500 uppercase">Accordo</span>
        <span
          className="min-w-[90px] font-display text-[34px] leading-none font-bold text-lagoon"
          data-testid="palco-accordo"
        >
          {current ? name(current) : NO_CHORD}
        </span>
        <span className="h-8 w-px bg-white/10" />
        <span className="text-[11px] text-fog-500">
          poi <span ref={countdown} />
        </span>
        <div className="flex items-center gap-2">
          {next.map((c, k) => (
            <span
              key={c.start}
              className={`font-display font-bold ${k === 0 ? "text-[22px] text-fog-100" : "text-[17px] text-fog-500"}`}
            >
              {name(c)}
            </span>
          ))}
        </div>
      </div>
    );

  return (
    <div
      className="flex h-full flex-col items-center justify-center gap-8"
      data-testid="palco-accordi"
    >
      <div className="flex items-end gap-10">
        <div className="flex flex-col items-center gap-3">
          <span className="text-[11px] tracking-[0.2em] text-fog-500 uppercase">Ora</span>
          <span
            className="font-display text-[clamp(72px,9vw,140px)] leading-none font-extrabold text-lagoon drop-shadow-[0_0_30px_rgba(34,195,214,0.35)]"
            data-testid="palco-accordo"
          >
            {current ? name(current) : NO_CHORD}
          </span>
        </div>
        {diagrams && current && current.root !== null && (
          <ChordDiagram chord={transpose(current, semitones)} name={name(current)} size={1.3} />
        )}
      </div>
      <div className="flex flex-col items-center gap-3">
        <span className="text-[11px] tracking-[0.2em] text-fog-500 uppercase">
          Poi <span ref={countdown} className="tracking-normal normal-case" />
        </span>
        <div className="flex items-center gap-3">
          {next.length ? (
            next.map((c, k) => (
              <span
                key={c.start}
                className={`rounded-xl px-4 py-2 font-display font-bold ring-1 ring-white/8 ${
                  k === 0 ? "bg-white/8 text-[32px] text-fog-100" : "text-[24px] text-fog-400"
                }`}
              >
                {name(c)}
              </span>
            ))
          ) : (
            <span className="text-[14px] text-fog-500">fine del brano</span>
          )}
        </div>
      </div>
    </div>
  );
}

function Stage() {
  const song = usePlayer((s) => s.song);
  const lyrics = usePlayer((s) => s.lyrics);
  const chords = usePlayer((s) => s.chords);
  const showLyrics = usePlaylistPlayer((s) => s.settings.lyrics);
  const { busy, finished, restart } = usePlaylistPlayer();
  const hasLyrics = showLyrics && !!lyrics?.lines.length;

  let body: ReactNode;
  if (busy && !song) body = <Waiting text={busy} />;
  else if (finished)
    body = (
      <div className="flex h-full flex-col items-center justify-center gap-5 text-center">
        <div className="font-display text-[30px] font-bold text-fog-100">Fine della playlist</div>
        <button
          type="button"
          onClick={() => void restart()}
          className="flex items-center gap-2 rounded-xl bg-lagoon/90 px-5 py-2.5 text-[14px] font-semibold text-sea-900 hover:bg-lagoon"
        >
          <Play size={16} className="fill-current" /> Ricomincia
        </button>
      </div>
    );
  else if (hasLyrics)
    body = (
      <div className="h-full min-h-0" data-testid="palco-testo">
        <LyricsView big />
      </div>
    );
  else if (chords) body = <StageChords big />;
  else
    body = (
      <div className="grid h-full place-items-center text-center text-[15px] text-fog-500">
        <div>
          {showLyrics
            ? "Nessun testo o accordo per questo brano"
            : "Nessun accordo per questo brano"}
          <div className="mt-1 text-[12.5px] text-fog-600">
            Si cercano dal brano aperto nell'editor (Testi e Accordi)
          </div>
        </div>
      </div>
    );

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-5">
      {song && <NowPlaying song={song} />}
      <div className="relative min-h-0 flex-1">
        {body}
        {busy && song && (
          <div className="absolute inset-x-0 top-2 flex justify-center">
            <span className="flex items-center gap-2 rounded-full bg-sea-950/80 px-4 py-2 text-[12.5px] text-fog-200 ring-1 ring-white/10">
              <LoaderCircle size={14} className="animate-spin text-lagoon" /> {busy}
            </span>
          </div>
        )}
      </div>
      {hasLyrics && chords && !finished && <StageChords big={false} />}
    </section>
  );
}

function Waiting({ text }: { text: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-fog-300">
      <LoaderCircle size={30} className="animate-spin text-lagoon" />
      <span className="text-[14px]">{text}</span>
    </div>
  );
}

// ---------------------------------------------------------------- bottom bar
function Progress() {
  const duration = usePlayer((s) => s.duration);
  const seek = usePlayer((s) => s.seek);
  const fill = useRef<HTMLDivElement>(null);
  const now = useRef<HTMLSpanElement>(null);
  useFrame(() => {
    const p = engine().position();
    if (fill.current) fill.current.style.width = `${duration ? (p / duration) * 100 : 0}%`;
    if (now.current) now.current.textContent = formatTime(p);
  });
  return (
    <div className="flex items-center gap-3">
      <span ref={now} className="tabular w-11 text-right text-[11.5px] text-fog-400">
        0:00
      </span>
      <div
        className="group relative h-5 flex-1 cursor-pointer"
        data-testid="palco-avanzamento"
        onPointerDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          seek(((e.clientX - r.left) / r.width) * duration);
        }}
      >
        <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-white/10 transition-[height] group-hover:h-2">
          <div ref={fill} className="island-line h-full rounded-full" />
        </div>
      </div>
      <span className="tabular w-11 text-[11.5px] text-fog-400">{formatTime(duration)}</span>
    </div>
  );
}

const REPEAT_NEXT: Record<RepeatMode, RepeatMode> = { no: "tutta", tutta: "brano", brano: "no" };
const REPEAT_TITLE: Record<RepeatMode, string> = {
  no: "Ripeti: no",
  tutta: "Ripeti: tutta la playlist",
  brano: "Ripeti: questo brano",
};

function ModeButton({
  on,
  title,
  onClick,
  children,
  testId,
}: {
  on: boolean;
  title: string;
  onClick(): void;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={on}
      onClick={onClick}
      data-testid={testId}
      className={`grid h-9 w-9 place-items-center rounded-full transition ${
        on
          ? "bg-lagoon/15 text-lagoon ring-1 ring-lagoon/40"
          : "text-fog-400 hover:bg-white/6 hover:text-fog-100"
      }`}
    >
      {children}
    </button>
  );
}

function KeyControl() {
  const semitones = usePlayer((s) => s.semitones);
  const setSemitones = usePlayer((s) => s.setSemitones);
  const key = usePlayer((s) => s.key);
  const btn =
    "grid h-8 w-8 place-items-center rounded-lg text-fog-300 hover:bg-white/8 hover:text-fog-100 disabled:opacity-30";
  return (
    <div
      className="flex h-10 items-center gap-1 rounded-xl bg-white/4 px-1 ring-1 ring-white/8"
      title="Tonalità per tutta la playlist (il tempo resta originale)"
    >
      <button
        type="button"
        className={btn}
        aria-label="Abbassa di un semitono"
        disabled={semitones <= -12}
        onClick={() => setSemitones(semitones - 1)}
      >
        <Minus size={15} />
      </button>
      <span
        className="flex min-w-[84px] flex-col items-center leading-tight"
        data-testid="palco-tonalita"
      >
        <span className="text-[9.5px] tracking-[0.16em] text-fog-500 uppercase">Tonalità</span>
        <span className="tabular text-[13px] font-semibold text-fog-100">
          {semitones === 0 ? "originale" : `${semitones > 0 ? "+" : ""}${semitones}`}
          {key && semitones !== 0 && (
            <span className="ml-1 font-normal text-fog-400">({keyName(key, semitones)})</span>
          )}
        </span>
      </span>
      <button
        type="button"
        className={btn}
        aria-label="Alza di un semitono"
        disabled={semitones >= 12}
        onClick={() => setSemitones(semitones + 1)}
      >
        <Plus size={15} />
      </button>
    </div>
  );
}

function MiniMixer({ onClose }: { onClose(): void }) {
  const { tracks, master, setFader, toggleMute, setMaster } = usePlayer();
  return (
    <div
      role="dialog"
      aria-label="Mixer della playlist"
      data-testid="palco-mixer"
      className="fade-up absolute right-0 bottom-[calc(100%+12px)] z-30 flex w-[360px] flex-col gap-2 rounded-2xl bg-sea-850/95 p-4 shadow-[0_20px_60px_rgba(0,0,0,0.6)] ring-1 ring-white/10 backdrop-blur-xl"
    >
      <div className="mb-1 flex items-center justify-between">
        <span className="font-display text-[14px] font-bold text-fog-100">
          Mixer della playlist
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Chiudi"
          className="grid h-7 w-7 place-items-center rounded-full text-fog-400 hover:bg-white/6 hover:text-fog-100"
        >
          <X size={14} />
        </button>
      </div>
      {TRACKS.map((s, i) => {
        const t = tracks[i]!;
        const Icon = TRACK_ICONS[s.id];
        return (
          <div
            key={s.id}
            className={`flex items-center gap-3 ${t.empty && s.id !== "click" ? "opacity-40" : ""}`}
          >
            <span className="grid w-5 place-items-center" style={{ color: s.color }}>
              <Icon size={16} />
            </span>
            <span className="w-[74px] truncate text-[12.5px] text-fog-200">{s.label}</span>
            <div className="flex-1">
              <Fader
                label={`Volume ${s.label}`}
                value={t.fader}
                unity={UNITY_FADER}
                color={s.color}
                onChange={(v) => setFader(i, v)}
                level={() => meters.stems[i] ?? 0}
              />
            </div>
            <button
              type="button"
              title={`Silenzia ${s.label}`}
              aria-pressed={t.muted}
              data-testid={`palco-mute-${s.id}`}
              onClick={() => toggleMute(i)}
              className={`h-7 w-7 rounded-md text-[11px] font-bold transition ${
                t.muted
                  ? "bg-fog-100 text-sea-900 shadow-[0_0_10px_rgba(232,239,245,0.45)]"
                  : "bg-sea-700/70 text-fog-400 ring-1 ring-white/5 hover:text-fog-100"
              }`}
            >
              M
            </button>
          </div>
        );
      })}
      <div className="mt-1 flex items-center gap-3 border-t border-white/8 pt-3">
        <span className="w-5" />
        <span className="w-[74px] text-[12.5px] text-fog-200">Master</span>
        <div className="flex-1">
          <Fader
            label="Volume generale"
            value={master}
            unity={UNITY_FADER}
            color="#b4c3d1"
            onChange={setMaster}
            level={() => meters.master}
          />
        </div>
        <span className="w-7" />
      </div>
      <p className="text-[11px] leading-snug text-fog-500">
        Vale per tutti i brani della playlist. Una traccia silenziata non viene caricata: se la
        riaccendi si carica in un attimo.
      </p>
    </div>
  );
}

function Controls() {
  const pl = usePlaylistPlayer();
  const { playing, togglePlay, song, loading } = usePlayer();
  const [mixer, setMixer] = useState(false);
  const [fs, toggleFs] = useFullscreen();
  const box = useRef<HTMLDivElement>(null);
  const ready = !!song && loading === null && !pl.busy;
  const nextSong = useLibrary((s) => s.songs.find((x) => x.id === pl.upcoming?.songId));

  useEffect(() => {
    if (!mixer) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setMixer(false);
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [mixer]);

  return (
    <footer className="glass relative z-20 flex shrink-0 flex-col gap-2 rounded-3xl px-6 pt-3 pb-4 ring-1 ring-white/8">
      <Progress />
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-6">
        <div className="min-w-0 text-[12px] text-fog-500" data-testid="palco-prossimo">
          {pl.upcoming && nextSong ? (
            <>
              Prossimo: <span className="text-fog-200">{nextSong.title}</span>{" "}
              {pl.upcoming.state === "pronto" ? (
                <span className="text-palm">· pronto</span>
              ) : pl.upcoming.state === "carico" ? (
                <span className="text-lagoon">· in caricamento…</span>
              ) : (
                <span className="text-coral">· non caricato</span>
              )}
            </>
          ) : pl.settings.repeat === "brano" ? (
            "Ripete questo brano"
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <ModeButton
            on={pl.settings.shuffle}
            title={pl.settings.shuffle ? "Casuale: sì" : "Casuale: no"}
            onClick={() => pl.setShuffle(!pl.settings.shuffle)}
            testId="palco-casuale"
          >
            <Shuffle size={17} />
          </ModeButton>
          <IconButton
            title="Brano precedente"
            onClick={() => void pl.prev()}
            className="h-10 w-10"
            disabled={!ready}
          >
            <SkipBack size={20} className="fill-current" />
          </IconButton>
          <button
            type="button"
            aria-label={playing ? "Pausa" : "Riproduci"}
            title={playing ? "Pausa (barra spaziatrice)" : "Riproduci (barra spaziatrice)"}
            onClick={togglePlay}
            disabled={!ready}
            data-testid="palco-play"
            className="group relative mx-1 grid h-[58px] w-[58px] place-items-center rounded-full transition-transform duration-150 hover:scale-105 active:scale-95 disabled:opacity-40"
          >
            <span
              className={`ring-conic absolute inset-0 rounded-full ${playing ? "spin-slow" : ""}`}
            />
            <span className="absolute inset-0 rounded-full opacity-60 blur-md ring-conic" />
            <span className="absolute inset-[2.5px] rounded-full bg-sea-900" />
            {playing ? (
              <Pause size={24} className="relative fill-fog-100 text-fog-100" />
            ) : (
              <Play size={24} className="relative ml-0.5 fill-fog-100 text-fog-100" />
            )}
          </button>
          <IconButton
            title="Brano successivo"
            onClick={() => void pl.next()}
            className="h-10 w-10"
            disabled={!ready}
          >
            <SkipForward size={20} className="fill-current" />
          </IconButton>
          <ModeButton
            on={pl.settings.repeat !== "no"}
            title={`${REPEAT_TITLE[pl.settings.repeat]} (clic per cambiare)`}
            onClick={() => pl.setRepeat(REPEAT_NEXT[pl.settings.repeat])}
            testId="palco-ripeti"
          >
            {pl.settings.repeat === "brano" ? <Repeat1 size={17} /> : <Repeat size={17} />}
          </ModeButton>
          <IconButton title="Stop" onClick={pl.stop} className="h-9 w-9" disabled={!ready}>
            <Square size={15} className="fill-current" />
          </IconButton>
        </div>

        <div className="flex items-center justify-end gap-2.5">
          <KeyControl />
          <MetronomeButton disabled={!ready} />
          <ModeButton
            on={pl.settings.lyrics}
            title={pl.settings.lyrics ? "Testi: mostrati" : "Testi: nascosti"}
            onClick={() => pl.setLyrics(!pl.settings.lyrics)}
            testId="palco-testi"
          >
            <MessageSquareText size={17} />
          </ModeButton>
          <div ref={box} className="relative">
            {mixer && <MiniMixer onClose={() => setMixer(false)} />}
            <ModeButton
              on={mixer}
              title="Mixer"
              onClick={() => setMixer(!mixer)}
              testId="palco-mixer-button"
            >
              <SlidersHorizontal size={17} />
            </ModeButton>
          </div>
          <ModeButton
            on={fs}
            title={fs ? "Esci dallo schermo intero (Esc)" : "Schermo intero"}
            onClick={toggleFs}
          >
            {fs ? <Minimize size={17} /> : <Maximize size={17} />}
          </ModeButton>
        </div>
      </div>
    </footer>
  );
}

// ---------------------------------------------------------------- screen
function usePalcoKeys() {
  const { togglePlay, skip, toggleMetronome } = usePlayer();
  const { next, prev } = usePlaylistPlayer();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        skip(-5);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        skip(5);
      } else if (e.key === "PageDown" || e.key === "n" || e.key === "N") {
        void next();
      } else if (e.key === "PageUp" || e.key === "p" || e.key === "P") {
        void prev();
      } else if (e.key === "m" || e.key === "M") {
        toggleMetronome();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, skip, toggleMetronome, next, prev]);
}

export function Palco() {
  const song = usePlayer((s) => s.song);
  const { name, exit } = usePlaylistPlayer();
  usePalcoKeys();
  const [fs] = useFullscreen();

  return (
    <main
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-sea-900"
      data-testid="palco"
    >
      {/* the cover, blurred, as the backdrop */}
      {song?.has_cover && (
        <img
          key={song.id}
          src={api.coverUrl(song.id)}
          alt=""
          aria-hidden
          className="fade-up pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-25 blur-3xl"
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(34,195,214,0.10),transparent_60%),linear-gradient(to_bottom,rgba(9,16,22,0.35),rgba(9,16,22,0.9))]" />

      <div
        className={`relative flex min-h-0 flex-1 flex-col gap-5 px-8 pb-6 ${fs ? "pt-7" : "pt-5"}`}
      >
        <header className="flex items-center gap-4">
          <div className="min-w-0">
            <div className="font-display text-[10.5px] font-semibold tracking-[0.3em] text-lagoon uppercase">
              Riproduzione playlist
            </div>
            <div className="truncate font-display text-[20px] font-bold text-fog-100">{name}</div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (document.fullscreenElement) void document.exitFullscreen();
              exit();
            }}
            data-testid="palco-esci"
            className="ml-auto flex items-center gap-2 rounded-xl px-4 py-2 text-[13px] font-medium text-fog-300 ring-1 ring-white/10 hover:bg-white/6 hover:text-fog-100"
          >
            <X size={15} /> Esci
          </button>
        </header>

        <div className="flex min-h-0 flex-1 gap-8">
          <Queue />
          <Stage />
        </div>

        <Controls />
      </div>
    </main>
  );
}
