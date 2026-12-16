import { AudioWaveform, Drum, Guitar, MicVocal, Sparkles } from "lucide-react";
import type { ComponentType } from "react";
import {
  formatDb,
  faderToGain,
  STEM_BY_ID,
  UNITY_FADER,
  type TrackId,
  type TrackState,
} from "../lib/stems";
import { meters, usePlayer } from "../store/player";
import { Fader, PanKnob, Toggle } from "./controls";
import { MetronomeIcon } from "./MetronomeIcon";

export const TRACK_ICONS: Record<
  TrackId,
  ComponentType<{ size?: number; strokeWidth?: number }>
> = {
  vocals: MicVocal,
  drums: Drum,
  bass: AudioWaveform,
  guitar: Guitar,
  other: Sparkles,
  click: MetronomeIcon,
};

/** Badge of an empty track: why it has nothing to play. */
function useEmptyLabel(track: TrackState): string {
  const job = usePlayer((s) => s.analysisJob);
  if (track.id !== "click") return "vuota";
  if (!job?.beats) return "non pronto";
  if (job.state === "errore") return "non disponibile";
  if (job.state === "in_coda") return "analisi in coda";
  return `analisi ${Math.round(job.progress * 100)}%`;
}

export function TrackHeader({
  index,
  track,
  dimmed,
}: {
  index: number;
  track: TrackState;
  dimmed: boolean;
}) {
  const s = STEM_BY_ID[track.id];
  const Icon = TRACK_ICONS[track.id];
  const { setFader, setPan, toggleMute, toggleSolo } = usePlayer();
  const off = track.empty;
  const emptyLabel = useEmptyLabel(track);

  return (
    <div
      className={`group relative flex h-full min-h-0 items-center gap-3 rounded-2xl py-2 pr-3 pl-4 transition-all duration-200 ${
        dimmed ? "opacity-45" : ""
      }`}
      style={{
        background: off
          ? "rgba(255,255,255,0.015)"
          : `linear-gradient(100deg, ${s.color}14, rgba(19,32,41,0.55) 45%)`,
        boxShadow: `inset 0 0 0 1px ${off ? "rgba(255,255,255,0.04)" : `${s.color}22`}`,
      }}
      data-testid={`track-${track.id}`}
    >
      {/* neon accent */}
      <div
        className="absolute top-3 bottom-3 left-0 w-[3px] rounded-full"
        style={{
          background: off ? "#284050" : s.color,
          boxShadow: off ? "none" : `0 0 10px ${s.color}`,
        }}
      />
      <div
        className="grid h-9 w-9 shrink-0 place-items-center rounded-xl"
        style={{
          background: off ? "rgba(255,255,255,0.04)" : `${s.color}22`,
          color: off ? "#6d8295" : s.glow,
          boxShadow: off ? "none" : `inset 0 0 0 1px ${s.color}44`,
        }}
      >
        <Icon size={18} strokeWidth={1.8} />
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <span className="truncate text-[13px] font-semibold tracking-wide text-fog-100">
            {s.label}
          </span>
          {off ? (
            <span
              className="truncate rounded-full bg-white/5 px-1.5 py-px text-[9.5px] font-medium tracking-wide text-fog-500 uppercase"
              data-testid={track.id === "click" ? "click-status" : undefined}
            >
              {emptyLabel}
            </span>
          ) : (
            <span className="tabular ml-auto text-[10.5px] text-fog-400">
              {formatDb(faderToGain(track.fader))} dB
            </span>
          )}
        </div>
        <Fader
          label={`Volume ${s.label}`}
          value={track.fader}
          unity={UNITY_FADER}
          color={s.color}
          disabled={off}
          onChange={(v) => setFader(index, v)}
          level={() => meters.stems[index] ?? 0}
        />
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <div className="flex flex-col gap-1">
          <Toggle
            on={track.muted}
            disabled={off}
            title={`Silenzia ${s.label} (M)`}
            onClick={() => toggleMute(index)}
            activeStyle={{
              background: "#e8eff5",
              color: "#0c141b",
              boxShadow: "0 0 10px rgba(232,239,245,0.45)",
            }}
          >
            M
          </Toggle>
          <Toggle
            on={track.solo}
            disabled={off}
            title={`Solo ${s.label} (S)`}
            onClick={() => toggleSolo(index)}
            activeStyle={{
              background: s.color,
              color: "#0c141b",
              boxShadow: `0 0 12px ${s.color}`,
            }}
          >
            S
          </Toggle>
        </div>
        <PanKnob
          value={track.pan}
          color={s.color}
          disabled={off}
          onChange={(v) => setPan(index, v)}
        />
      </div>
    </div>
  );
}
