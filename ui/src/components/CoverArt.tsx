import { useState } from "react";
import { api, type SongMeta } from "../lib/api";
import { Logo } from "./Brand";

/** Cover image, or the app logo (as supplied) when the song has none. */
export function CoverArt({
  song,
  size,
  rounded = "rounded-xl",
}: {
  song: SongMeta;
  size?: number;
  rounded?: string;
}) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const style = size ? { width: size, height: size } : undefined;
  if (song.has_cover && !failed) {
    return (
      <div
        className={`relative shrink-0 overflow-hidden bg-sea-800 shadow-[0_6px_20px_rgba(0,0,0,0.45)] ring-1 ring-white/10 ${rounded} ${size ? "" : "h-full w-full"} ${loaded ? "" : "animate-pulse"}`}
        style={style}
      >
        <img
          src={api.coverUrl(song.id)}
          alt=""
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`h-full w-full object-cover transition-opacity duration-500 ${loaded ? "opacity-100" : "opacity-0"}`}
        />
      </div>
    );
  }
  return (
    <div
      className={`shrink-0 overflow-hidden bg-sea-800 ring-1 ring-white/10 ${rounded} ${size ? "" : "h-full w-full"}`}
      style={style}
    >
      <Logo className="h-full w-full object-cover" />
    </div>
  );
}
