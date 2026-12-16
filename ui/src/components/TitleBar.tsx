import { Info, Library, ListVideo, X } from "lucide-react";
import { useState } from "react";
import { usePlayer } from "../store/player";
import { usePlaylistPlayer } from "../store/playlist";
import { About } from "./About";
import { SettingsButton } from "./Folders";
import { Mark, Wordmark } from "./Brand";
import { SongMenuButton } from "./LibraryDialogs";

export function TitleBar() {
  const { view, song, goHome, goEditor, closeSong, playing, playlistMode } = usePlayer();
  const playlist = usePlaylistPlayer((s) => (s.active ? s.name : null));
  const exitPlaylist = usePlaylistPlayer((s) => s.exit);
  const [about, setAbout] = useState(false);

  const tab = (active: boolean) =>
    `no-drag group relative flex h-[34px] items-center gap-2 rounded-t-xl px-4 text-[12.5px] font-medium transition-colors ${
      active ? "bg-sea-850 text-fog-100" : "text-fog-400 hover:bg-white/4 hover:text-fog-100"
    }`;

  return (
    <header className="drag relative flex h-11 shrink-0 items-end gap-5 pr-[150px] pl-4">
      <button
        type="button"
        onClick={() => setAbout(true)}
        title="Informazioni su Isola Aux"
        aria-label="Informazioni su Isola Aux"
        data-testid="about-apri"
        className="no-drag group flex h-11 items-center gap-2.5 rounded-lg"
      >
        <Mark size={24} />
        <Wordmark className="text-[13px] text-fog-100" />
        <Info
          size={14}
          className="text-fog-500 transition-colors group-hover:text-fog-100"
          aria-hidden
        />
      </button>
      {about && <About onClose={() => setAbout(false)} />}
      <nav className="flex items-end gap-1">
        <button type="button" className={tab(view === "home")} onClick={goHome}>
          <Library size={15} />
          Libreria
        </button>
        {playlist !== null && (
          <div
            className={tab(view === "palco")}
            onClick={() => usePlayer.setState({ view: "palco" })}
            role="tab"
            data-testid="palco-tab"
          >
            <ListVideo size={15} className={playing ? "text-lagoon" : ""} />
            <span className="max-w-[260px] truncate">{playlist}</span>
            <button
              type="button"
              title="Ferma la playlist"
              onClick={(e) => {
                e.stopPropagation();
                exitPlaylist();
              }}
              className="-mr-1.5 grid h-5 w-5 place-items-center rounded-md text-fog-500 opacity-70 hover:bg-white/10 hover:text-fog-100"
            >
              <X size={13} />
            </button>
          </div>
        )}
        {song && !playlistMode && (
          <div
            className={tab(view === "editor")}
            onClick={goEditor}
            role="tab"
            data-testid="song-tab"
          >
            {playing && (
              <span className="flex h-3 items-end gap-[2px]" aria-hidden>
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className="w-[2px] animate-pulse rounded-full bg-lagoon"
                    style={{ height: `${50 + i * 25}%`, animationDelay: `${i * 0.15}s` }}
                  />
                ))}
              </span>
            )}
            <span className="max-w-[260px] truncate">{song.title}</span>
            <SongMenuButton
              song={song}
              size={14}
              className="-mr-1 grid h-5 w-5 place-items-center rounded-md text-fog-500 opacity-70 hover:bg-white/10 hover:text-fog-100 aria-expanded:opacity-100"
            />
            <button
              type="button"
              title="Chiudi il brano"
              onClick={(e) => {
                e.stopPropagation();
                closeSong();
              }}
              className="-mr-1.5 grid h-5 w-5 place-items-center rounded-md text-fog-500 opacity-70 hover:bg-white/10 hover:text-fog-100"
            >
              <X size={13} />
            </button>
          </div>
        )}
      </nav>
      <div className="ml-auto flex h-11 items-center">
        <SettingsButton />
      </div>
    </header>
  );
}
