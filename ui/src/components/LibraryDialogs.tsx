// Library operations on a song or a playlist: the song menu ("⋯") and the dialogs it opens
// (delete, regenerate, title and artist, new/rename/delete playlist). One <LibraryDialogs/>
// is mounted in App; menus and buttons open a dialog through `useDialogs`.
import {
  Check,
  Download,
  ListPlus,
  MoreHorizontal,
  Pencil,
  Play,
  RefreshCw,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { api, type Playlist, type SongMeta } from "../lib/api";
import { playlistsOf, regenerating } from "../lib/library";
import { withDefaults, type PlayerSettings, type RepeatMode } from "../lib/playlist";
import { STEMS } from "../lib/stems";
import { useLibrary } from "../store/library";
import { usePlayer } from "../store/player";
import { usePlaylistPlayer } from "../store/playlist";
import { useExportDialog } from "./ExportDialog";
import { TRACK_ICONS } from "./TrackHeader";

type Dialog =
  | { type: "delete-song"; song: SongMeta }
  | { type: "regenerate"; song: SongMeta }
  | { type: "song-info"; song: SongMeta }
  | { type: "playlist-new"; addSong?: string }
  | { type: "playlist-rename"; playlist: Playlist }
  | { type: "playlist-delete"; playlist: Playlist }
  | { type: "play-playlist"; playlist: Playlist; fromSong?: string }
  | { type: "stop-playlist"; songId: string };

export const useDialogs = create<{ dialog: Dialog | null; open(d: Dialog | null): void }>(
  (set) => ({ dialog: null, open: (dialog) => set({ dialog }) }),
);

const errorText = (e: unknown) => (e as Error).message;

// ---------------------------------------------------------------- building blocks
export function Modal({
  title,
  label,
  onClose,
  children,
  width = 460,
}: {
  title: string;
  label: string;
  onClose(): void;
  children: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-sea-950/70 backdrop-blur-sm"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-label={label}
        data-testid={label}
        style={{ width }}
        className="fade-up flex max-h-[90vh] flex-col gap-4 rounded-2xl bg-sea-850 p-6 shadow-[0_20px_60px_rgba(0,0,0,0.6)] ring-1 ring-white/10"
      >
        <div className="flex items-center justify-between gap-4">
          <span className="font-display text-[16px] font-bold text-fog-100">{title}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-fog-400 hover:bg-white/6 hover:text-fog-100"
          >
            <X size={15} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function Buttons({
  onCancel,
  confirm,
  onConfirm,
  danger = false,
  disabled = false,
}: {
  onCancel(): void;
  confirm: string;
  onConfirm(): void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="mt-1 flex justify-end gap-2">
      <button
        type="button"
        onClick={onCancel}
        className="rounded-xl px-4 py-2 text-[13px] font-medium text-fog-300 hover:bg-white/6 hover:text-fog-100"
      >
        Annulla
      </button>
      <button
        type="button"
        onClick={onConfirm}
        disabled={disabled}
        className={`rounded-xl px-4 py-2 text-[13px] font-semibold transition-all disabled:opacity-40 ${
          danger
            ? "bg-coral text-sea-950 hover:brightness-110"
            : "bg-lagoon/90 text-sea-900 hover:bg-lagoon"
        }`}
      >
        {confirm}
      </button>
    </div>
  );
}

function Check2({
  checked,
  onChange,
  children,
  testId,
}: {
  checked: boolean;
  onChange(v: boolean): void;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl px-3 py-2.5 text-[13px] text-fog-200 ring-1 ring-white/8 hover:bg-white/4">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        data-testid={testId}
        className="mt-0.5 h-4 w-4 accent-lagoon"
      />
      <span>{children}</span>
    </label>
  );
}

const Warning = ({ children }: { children: ReactNode }) => (
  <div className="flex gap-2.5 rounded-xl bg-coral/10 px-3.5 py-3 text-[12.5px] leading-relaxed text-fog-200 ring-1 ring-coral/25">
    <TriangleAlert size={16} className="mt-0.5 shrink-0 text-coral" />
    <div>{children}</div>
  </div>
);

// ---------------------------------------------------------------- dialogs
function DeleteSongDialog({ song, close }: { song: SongMeta; close(): void }) {
  const { playlists, jobs, deleteSong } = useLibrary();
  const toast = usePlayer((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const inLists = playlistsOf(song.id, playlists);
  const working = jobs.some(
    (j) => j.song_id === song.id && (j.state === "in_coda" || j.state === "in_corso"),
  );
  const run = async () => {
    setBusy(true);
    try {
      await deleteSong(song.id);
      toast(`«${song.title}» eliminato`);
      close();
    } catch (e) {
      toast(`Eliminazione non riuscita: ${errorText(e)}`, "errore");
      setBusy(false);
    }
  };
  return (
    <Modal title="Eliminare il brano?" label="elimina-brano" onClose={close}>
      <div className="text-[13.5px] text-fog-200">
        <span className="font-semibold text-fog-100">{song.title}</span>
        {song.artist && <span className="text-fog-400"> · {song.artist}</span>}
      </div>
      <Warning>
        Si cancella tutto quello che è salvato per questo brano: audio originale, tracce separate,
        battute, accordi, testo, copertina e mixer. <b>Non si può annullare.</b>
        {inLists.length > 0 && (
          <> Verrà tolto anche dalle playlist: {inLists.map((p) => p.name).join(", ")}.</>
        )}
        {working && <> L'elaborazione in corso su questo brano verrà interrotta.</>}
      </Warning>
      <Buttons
        onCancel={close}
        confirm={busy ? "Elimino…" : "Elimina"}
        onConfirm={() => void run()}
        danger
        disabled={busy}
      />
    </Modal>
  );
}

function RegenerateDialog({ song, close }: { song: SongMeta; close(): void }) {
  const regenerateSong = useLibrary((s) => s.regenerateSong);
  const toast = usePlayer((s) => s.toast);
  const [analysis, setAnalysis] = useState(true);
  const [lyrics, setLyrics] = useState(false);
  const [had, setHad] = useState<{ chords: boolean; lyrics: boolean } | null>(null);

  // by default, redo what the song had
  useEffect(() => {
    let alive = true;
    api
      .analysis(song.id)
      .then((a) => {
        if (!alive) return;
        const h = { chords: !!(a?.beats || a?.chords), lyrics: !!a?.lyrics?.lines.length };
        setHad(h);
        setAnalysis(h.chords);
        setLyrics(h.lyrics);
      })
      .catch(() => alive && setHad({ chords: false, lyrics: false }));
    return () => {
      alive = false;
    };
  }, [song.id]);

  const run = async () => {
    try {
      await regenerateSong(song.id, { analysis, lyrics });
      toast(`«${song.title}» in rigenerazione: lo trovi in libreria con l'avanzamento`);
      close();
    } catch (e) {
      toast(`Rigenerazione non riuscita: ${errorText(e)}`, "errore");
    }
  };
  return (
    <Modal title="Rigenerare il brano?" label="rigenera-brano" onClose={close} width={500}>
      <div className="text-[13px] leading-relaxed text-fog-300">
        Rifaccio da capo la separazione delle tracce di{" "}
        <span className="font-semibold text-fog-100">{song.title}</span> partendo dall'audio
        originale. Ci vogliono alcuni minuti; intanto il brano non si può aprire.
      </div>
      <div className="flex flex-col gap-2">
        <Check2 checked={analysis} onChange={setAnalysis} testId="rigenera-analisi">
          Rifai anche battute e accordi
        </Check2>
        <Check2 checked={lyrics} onChange={setLyrics} testId="rigenera-testo">
          Cerca di nuovo il testo (LRCLIB, altrimenti dalla voce)
        </Check2>
      </div>
      <Warning>
        Le analisi di prima si cancellano, comprese le <b>correzioni fatte a mano</b>: accordi
        corretti, incollati o importati, testo incollato e spostamento del testo. Il mixer resta
        com'è.
      </Warning>
      <Buttons
        onCancel={close}
        confirm="Rigenera"
        onConfirm={() => void run()}
        disabled={had === null}
      />
    </Modal>
  );
}

function NameField({
  initial,
  placeholder,
  onSubmit,
}: {
  initial: string;
  placeholder: string;
  onSubmit(name: string): void;
}) {
  const [name, setName] = useState(initial);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onSubmit(name.trim());
      }}
    >
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={placeholder}
        maxLength={60}
        data-testid="nome-playlist"
        className="rounded-xl bg-sea-950/70 px-4 py-2.5 text-[14px] text-fog-100 ring-1 ring-white/10 outline-none focus:ring-lagoon/60"
      />
      <div className="flex justify-end">
        <button
          type="submit"
          disabled={!name.trim()}
          className="rounded-xl bg-lagoon/90 px-4 py-2 text-[13px] font-semibold text-sea-900 hover:bg-lagoon disabled:opacity-40"
        >
          Salva
        </button>
      </div>
    </form>
  );
}

function PlaylistNewDialog({ addSong, close }: { addSong?: string; close(): void }) {
  const { createPlaylist, setInPlaylist } = useLibrary();
  const toast = usePlayer((s) => s.toast);
  return (
    <Modal title="Nuova playlist" label="nuova-playlist" onClose={close}>
      <NameField
        initial=""
        placeholder="Es. Da studiare, Grunge, Repertorio live…"
        onSubmit={(name) => {
          createPlaylist(name)
            .then(async (p) => {
              if (addSong) await setInPlaylist(p.id, addSong, true);
              toast(addSong ? `Brano aggiunto a «${p.name}»` : `Playlist «${p.name}» creata`);
              close();
            })
            .catch((e) => toast(errorText(e), "errore"));
        }}
      />
    </Modal>
  );
}

function PlaylistRenameDialog({ playlist, close }: { playlist: Playlist; close(): void }) {
  const renamePlaylist = useLibrary((s) => s.renamePlaylist);
  const toast = usePlayer((s) => s.toast);
  return (
    <Modal title="Rinomina la playlist" label="rinomina-playlist" onClose={close}>
      <NameField
        initial={playlist.name}
        placeholder="Nome della playlist"
        onSubmit={(name) => {
          renamePlaylist(playlist.id, name)
            .then(close)
            .catch((e) => toast(errorText(e), "errore"));
        }}
      />
    </Modal>
  );
}

function PlaylistDeleteDialog({ playlist, close }: { playlist: Playlist; close(): void }) {
  const deletePlaylist = useLibrary((s) => s.deletePlaylist);
  const toast = usePlayer((s) => s.toast);
  return (
    <Modal title="Eliminare la playlist?" label="conferma-elimina-playlist" onClose={close}>
      <div className="text-[13px] leading-relaxed text-fog-300">
        Elimino la playlist <span className="font-semibold text-fog-100">{playlist.name}</span>. I
        brani che contiene <b className="text-fog-100">restano nella libreria</b>.
      </div>
      <Buttons
        onCancel={close}
        confirm="Elimina la playlist"
        danger
        onConfirm={() => {
          deletePlaylist(playlist.id)
            .then(close)
            .catch((e) => toast(errorText(e), "errore"));
        }}
      />
    </Modal>
  );
}

function SongInfoDialog({ song, close }: { song: SongMeta; close(): void }) {
  const editSong = useLibrary((s) => s.editSong);
  const [title, setTitle] = useState(song.title);
  const [artist, setArtist] = useState(song.artist);
  const field =
    "rounded-xl bg-sea-950/70 px-4 py-2.5 text-[14px] text-fog-100 ring-1 ring-white/10 outline-none focus:ring-lagoon/60";
  return (
    <Modal title="Titolo e artista" label="titolo-artista" onClose={close}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          void editSong(song.id, { title: title.trim(), artist: artist.trim() }).then(close);
        }}
      >
        <label className="flex flex-col gap-1.5 text-[12px] text-fog-400">
          Titolo
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-[12px] text-fog-400">
          Artista
          <input value={artist} onChange={(e) => setArtist(e.target.value)} className={field} />
        </label>
        <div className="mt-1 flex justify-end">
          <button
            type="submit"
            disabled={!title.trim()}
            className="rounded-xl bg-lagoon/90 px-4 py-2 text-[13px] font-semibold text-sea-900 hover:bg-lagoon disabled:opacity-40"
          >
            Salva
          </button>
        </div>
      </form>
    </Modal>
  );
}

const REPEAT_LABEL: Record<RepeatMode, string> = {
  no: "No",
  tutta: "Tutta la playlist",
  brano: "Lo stesso brano",
};

function PlayPlaylistDialog({
  playlist,
  fromSong,
  close,
}: {
  playlist: Playlist;
  fromSong?: string;
  close(): void;
}) {
  const songs = useLibrary((s) => s.songs);
  const start = usePlaylistPlayer((s) => s.start);
  const [st, setSt] = useState<PlayerSettings>(() => withDefaults(playlist.player));
  const ready = playlist.songs.filter((id) =>
    songs.some((s) => s.id === id && s.status === "pronto"),
  ).length;
  const from = fromSong ? songs.find((s) => s.id === fromSong) : undefined;
  type Tid = keyof PlayerSettings["mixer"]["tracks"];
  const muted = (id: Tid) => !!st.mixer.tracks[id]?.muted;
  const setMuted = (id: Tid, on: boolean) =>
    setSt({
      ...st,
      mixer: {
        ...st.mixer,
        tracks: { ...st.mixer.tracks, [id]: { ...st.mixer.tracks[id]!, muted: on } },
      },
    });

  return (
    <Modal
      title={`Riproduci «${playlist.name}»`}
      label="riproduci-playlist"
      onClose={close}
      width={540}
    >
      <div className="text-[13px] text-fog-400">
        {ready === playlist.songs.length
          ? `${ready} ${ready === 1 ? "brano" : "brani"}`
          : `${ready} brani pronti su ${playlist.songs.length}: gli altri verranno saltati`}
        {from && (
          <>
            {" "}
            · si parte da <span className="text-fog-200">{from.title}</span>
          </>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-[11px] font-semibold tracking-[0.16em] text-fog-500 uppercase">
          Tracce da silenziare in tutti i brani
        </span>
        <div className="flex flex-wrap gap-2">
          {STEMS.map((s) => {
            const Icon = TRACK_ICONS[s.id];
            const on = muted(s.id);
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={on}
                data-testid={`silenzia-${s.id}`}
                onClick={() => setMuted(s.id, !on)}
                className={`flex h-9 items-center gap-2 rounded-full px-3.5 text-[12.5px] font-medium ring-1 transition ${
                  on ? "bg-white/4 text-fog-500 line-through ring-white/10" : "text-fog-100"
                }`}
                style={
                  on
                    ? undefined
                    : { boxShadow: `inset 0 0 0 1px ${s.color}66`, background: `${s.color}18` }
                }
              >
                <span style={{ color: on ? undefined : s.color }}>
                  <Icon size={15} />
                </span>
                {s.label}
              </button>
            );
          })}
        </div>
        <span className="text-[11.5px] text-fog-500">
          Barrate = silenziate. Si possono riaccendere dal mixer durante la riproduzione.
        </span>
      </div>

      <div className="flex flex-col gap-2">
        <Check2
          checked={st.lyrics}
          onChange={(lyrics) => setSt({ ...st, lyrics })}
          testId="riproduci-testi"
        >
          Mostra i testi (se il brano li ha già)
        </Check2>
        <Check2
          checked={!muted("click")}
          onChange={(on) => setMuted("click", !on)}
          testId="riproduci-metronomo"
        >
          Metronomo (nei brani con le battute analizzate)
        </Check2>
        <Check2
          checked={st.shuffle}
          onChange={(shuffle) => setSt({ ...st, shuffle })}
          testId="riproduci-casuale"
        >
          Ordine casuale
        </Check2>
      </div>

      <div className="flex items-center gap-3">
        <span className="text-[12.5px] text-fog-300">Ripeti</span>
        <div className="flex rounded-xl bg-sea-950/60 p-1 ring-1 ring-white/8">
          {(["no", "tutta", "brano"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={st.repeat === m}
              onClick={() => setSt({ ...st, repeat: m })}
              className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
                st.repeat === m ? "bg-fog-100 text-sea-900" : "text-fog-400 hover:text-fog-100"
              }`}
            >
              {REPEAT_LABEL[m]}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-1 flex justify-end gap-2">
        <button
          type="button"
          onClick={close}
          className="rounded-xl px-4 py-2 text-[13px] font-medium text-fog-300 hover:bg-white/6 hover:text-fog-100"
        >
          Annulla
        </button>
        <button
          type="button"
          disabled={ready === 0}
          data-testid="riproduci-avvia"
          onClick={() => {
            close();
            void start(playlist.id, st, fromSong);
          }}
          className="flex items-center gap-2 rounded-xl bg-lagoon/90 px-5 py-2 text-[13px] font-semibold text-sea-900 hover:bg-lagoon disabled:opacity-40"
        >
          <Play size={15} className="fill-current" /> Riproduci
        </button>
      </div>
    </Modal>
  );
}

function StopPlaylistDialog({ songId, close }: { songId: string; close(): void }) {
  const exit = usePlaylistPlayer((s) => s.exit);
  const openSong = usePlayer((s) => s.openSong);
  return (
    <Modal title="Interrompere la playlist?" label="ferma-playlist" onClose={close}>
      <div className="text-[13px] leading-relaxed text-fog-300">
        Sta suonando una playlist. Per aprire questo brano nell'editor la riproduzione si ferma.
      </div>
      <Buttons
        onCancel={close}
        confirm="Ferma e apri il brano"
        onConfirm={() => {
          close();
          exit();
          void openSong(songId);
        }}
      />
    </Modal>
  );
}

export function LibraryDialogs() {
  const { dialog, open } = useDialogs();
  if (!dialog) return null;
  const close = () => open(null);
  switch (dialog.type) {
    case "delete-song":
      return <DeleteSongDialog song={dialog.song} close={close} />;
    case "regenerate":
      return <RegenerateDialog song={dialog.song} close={close} />;
    case "song-info":
      return <SongInfoDialog song={dialog.song} close={close} />;
    case "playlist-new":
      return <PlaylistNewDialog addSong={dialog.addSong} close={close} />;
    case "playlist-rename":
      return <PlaylistRenameDialog playlist={dialog.playlist} close={close} />;
    case "playlist-delete":
      return <PlaylistDeleteDialog playlist={dialog.playlist} close={close} />;
    case "play-playlist":
      return (
        <PlayPlaylistDialog playlist={dialog.playlist} fromSong={dialog.fromSong} close={close} />
      );
    case "stop-playlist":
      return <StopPlaylistDialog songId={dialog.songId} close={close} />;
  }
}

// ---------------------------------------------------------------- song menu
function MenuItem({
  icon,
  children,
  onClick,
  danger = false,
  disabled = false,
  testId,
}: {
  icon: ReactNode;
  children: ReactNode;
  onClick(): void;
  danger?: boolean;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors disabled:opacity-35 ${
        danger ? "text-coral hover:bg-coral/12" : "text-fog-200 hover:bg-white/7 hover:text-fog-100"
      }`}
    >
      <span className="grid w-4 shrink-0 place-items-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </button>
  );
}

const MENU_W = 248;

/** "⋯" button with the song's library operations (Home card and open song tab). */
export function SongMenuButton({
  song,
  className = "",
  size = 16,
}: {
  song: SongMeta;
  className?: string;
  size?: number;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const { playlists, jobs, setInPlaylist, view } = useLibrary();
  const shownPlaylist =
    view.kind === "playlist" ? playlists.find((p) => p.id === view.id) : undefined;
  const toast = usePlayer((s) => s.toast);
  const openDialog = useDialogs((s) => s.open);
  const busy = !!regenerating(song.id, jobs);

  useEffect(() => {
    if (!at) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !button.current?.contains(t)) setAt(null);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && setAt(null);
    const shut = () => setAt(null);
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", key);
    window.addEventListener("resize", shut);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", shut);
    };
  }, [at]);

  // keep the menu inside the window
  useLayoutEffect(() => {
    if (!at || !menu.current) return;
    const h = menu.current.offsetHeight;
    const y = Math.min(at.y, window.innerHeight - h - 8);
    if (y !== at.y) setAt({ ...at, y: Math.max(8, y) });
  }, [at]);

  const toggle = () => {
    if (at) return setAt(null);
    const r = button.current!.getBoundingClientRect();
    const x = Math.max(8, Math.min(r.right - MENU_W, window.innerWidth - MENU_W - 8));
    setAt({ x, y: r.bottom + 6 });
  };
  const act = (d: Parameters<typeof openDialog>[0]) => {
    setAt(null);
    openDialog(d);
  };
  const member = (p: Playlist) => p.songs.includes(song.id);

  return (
    <>
      <button
        ref={button}
        type="button"
        title="Altre azioni"
        aria-label={`Altre azioni per ${song.title}`}
        aria-haspopup="menu"
        aria-expanded={!!at}
        data-testid={`menu-${song.id}`}
        onClick={(e) => {
          e.stopPropagation();
          toggle();
        }}
        className={className}
      >
        <MoreHorizontal size={size} />
      </button>
      {at &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            data-testid="song-menu"
            style={{ left: at.x, top: at.y, width: MENU_W }}
            className="glass fade-up fixed z-50 flex max-h-[80vh] flex-col overflow-y-auto rounded-2xl p-1.5 shadow-[0_18px_50px_rgba(0,0,0,0.55)] ring-1 ring-white/12"
            onClick={(e) => e.stopPropagation()}
          >
            {shownPlaylist?.songs.includes(song.id) && !busy && (
              <MenuItem
                icon={<Play size={14} />}
                testId="riproduci-da-qui"
                onClick={() =>
                  act({ type: "play-playlist", playlist: shownPlaylist, fromSong: song.id })
                }
              >
                Riproduci la playlist da qui
              </MenuItem>
            )}
            <MenuItem icon={<Pencil size={14} />} onClick={() => act({ type: "song-info", song })}>
              Titolo e artista…
            </MenuItem>
            <MenuItem
              icon={<Download size={14} />}
              disabled={busy || song.status !== "pronto"}
              testId="azione-esporta"
              onClick={() => {
                setAt(null);
                useExportDialog.getState().open({ kind: "song", song });
              }}
            >
              Esporta…
            </MenuItem>
            <div className="mx-2.5 mt-2 mb-1 text-[10.5px] font-semibold tracking-[0.16em] text-fog-500 uppercase">
              Playlist
            </div>
            {playlists.map((p) => (
              <MenuItem
                key={p.id}
                testId={`in-playlist-${p.name}`}
                icon={
                  <span
                    className={`grid h-4 w-4 place-items-center rounded-[5px] ring-1 ${
                      member(p) ? "bg-lagoon text-sea-900 ring-lagoon" : "ring-white/25"
                    }`}
                  >
                    {member(p) && <Check size={12} strokeWidth={3} />}
                  </span>
                }
                onClick={() => {
                  setInPlaylist(p.id, song.id, !member(p)).catch((e) =>
                    toast(errorText(e), "errore"),
                  );
                }}
              >
                {p.name}
              </MenuItem>
            ))}
            <MenuItem
              icon={<ListPlus size={15} />}
              onClick={() => act({ type: "playlist-new", addSong: song.id })}
            >
              Nuova playlist…
            </MenuItem>
            <div className="mx-2 my-1.5 h-px bg-white/8" />
            <MenuItem
              icon={<RefreshCw size={14} />}
              disabled={busy}
              testId="azione-rigenera"
              onClick={() => act({ type: "regenerate", song })}
            >
              {busy ? "In rigenerazione…" : "Rigenera dall'originale…"}
            </MenuItem>
            <MenuItem
              icon={<Trash2 size={14} />}
              danger
              testId="azione-elimina"
              onClick={() => act({ type: "delete-song", song })}
            >
              Elimina il brano…
            </MenuItem>
          </div>,
          document.body,
        )}
    </>
  );
}
