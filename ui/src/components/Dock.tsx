// Bottom centre of the editor: the "Testi | Accordi" bar (as in the reference screen)
// and, above it, the panel that is open (one at a time).
import { Guitar, MessageSquareText } from "lucide-react";
import type { ComponentType } from "react";
import { usePlayer } from "../store/player";
import { ChordImportDialog } from "./ChordImport";
import { ChordsPanel } from "./Chords";
import { LyricsImportDialog, LyricsPanel } from "./Lyrics";

function DockButton({
  Icon,
  label,
  on,
  onClick,
  title,
  testId,
}: {
  Icon: ComponentType<{ size?: number }>;
  label: string;
  on: boolean;
  onClick: () => void;
  title: string;
  testId: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      aria-pressed={on}
      title={title}
      className={`flex h-10 items-center gap-2 rounded-full px-5 text-[13.5px] font-medium transition ${
        on ? "bg-lagoon/15 text-lagoon ring-1 ring-lagoon/45" : "text-fog-300 hover:text-fog-100"
      }`}
    >
      <Icon size={16} /> {label}
    </button>
  );
}

export function Dock() {
  const { chordsPanel, lyricsPanel, toggleChordsPanel, toggleLyricsPanel } = usePlayer();
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex flex-col items-center gap-3">
      <ChordImportDialog />
      <LyricsImportDialog />
      {chordsPanel && <ChordsPanel />}
      {lyricsPanel && <LyricsPanel />}
      <div className="pointer-events-auto flex items-center gap-1 rounded-full bg-sea-850/90 p-1 ring-1 ring-white/10 backdrop-blur-xl">
        <DockButton
          Icon={MessageSquareText}
          label="Testi"
          on={lyricsPanel}
          onClick={toggleLyricsPanel}
          title="Testi (tasto T)"
          testId="lyrics-button"
        />
        <DockButton
          Icon={Guitar}
          label="Accordi"
          on={chordsPanel}
          onClick={toggleChordsPanel}
          title="Accordi (tasto C)"
          testId="chords-button"
        />
      </div>
    </div>
  );
}
