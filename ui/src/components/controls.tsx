// Custom mixer controls: horizontal fader with live meter, rotary pan knob, toggles.
import { useRef, type ReactNode } from "react";
import { useFrame } from "../lib/raf";

function useDrag(
  onMove: (dx: number, dy: number, e: PointerEvent) => void,
  onStart?: (e: PointerEvent) => void,
) {
  return (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    let x = e.clientX;
    let y = e.clientY;
    onStart?.(e.nativeEvent);
    const move = (ev: PointerEvent) => {
      onMove(ev.clientX - x, ev.clientY - y, ev);
      x = ev.clientX;
      y = ev.clientY;
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
}

/**
 * Horizontal fader. value 0..1; `unity` marks 0 dB (double click returns there).
 * `level()` (0..1, optional) drives the glowing meter inside the groove.
 */
export function Fader({
  value,
  onChange,
  color,
  unity,
  disabled,
  level,
  label,
  width = "100%",
}: {
  value: number;
  onChange: (v: number) => void;
  color: string;
  unity: number;
  disabled?: boolean;
  level?: () => number;
  label: string;
  width?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const meter = useRef<HTMLDivElement>(null);
  const setFromX = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    onChange(Math.max(0, Math.min(1, (clientX - r.left) / r.width)));
  };
  const down = useDrag(
    (_dx, _dy, e) => setFromX(e.clientX),
    (e) => setFromX(e.clientX),
  );

  useFrame(() => {
    if (!meter.current || !level) return;
    const lv = Math.min(1, Math.sqrt(level()));
    meter.current.style.transform = `scaleX(${lv})`;
  });

  return (
    <div
      ref={track}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      tabIndex={disabled ? -1 : 0}
      className={`group relative h-5 cursor-pointer touch-none outline-none ${disabled ? "pointer-events-none opacity-35" : ""}`}
      style={{ width }}
      onPointerDown={down}
      onDoubleClick={() => onChange(unity)}
      onWheel={(e) => onChange(Math.max(0, Math.min(1, value - Math.sign(e.deltaY) * 0.02)))}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowDown") onChange(Math.max(0, value - 0.02));
        if (e.key === "ArrowRight" || e.key === "ArrowUp") onChange(Math.min(1, value + 0.02));
      }}
    >
      {/* groove */}
      <div className="absolute top-1/2 right-0 left-0 h-[6px] -translate-y-1/2 overflow-hidden rounded-full bg-sea-950/80 ring-1 ring-white/5">
        <div
          className="absolute inset-y-0 left-0 rounded-full"
          style={{
            width: `${value * 100}%`,
            background: `linear-gradient(90deg, ${color}33, ${color}aa)`,
          }}
        />
        <div
          ref={meter}
          className="absolute inset-y-[1.5px] left-0 w-full origin-left rounded-full"
          style={{
            background: `linear-gradient(90deg, ${color}, #fff)`,
            opacity: 0.75,
            transform: "scaleX(0)",
          }}
        />
      </div>
      {/* 0 dB tick */}
      <div
        className="absolute top-[3px] bottom-[3px] w-px bg-white/25"
        style={{ left: `${unity * 100}%` }}
      />
      {/* thumb */}
      <div
        className="absolute top-1/2 h-[18px] w-[10px] -translate-x-1/2 -translate-y-1/2 rounded-[4px] border border-white/40 bg-fog-100 shadow-[0_0_0_3px_rgba(0,0,0,0.35)] transition-transform group-active:scale-110"
        style={{
          left: `${value * 100}%`,
          boxShadow: `0 0 12px ${color}aa, 0 1px 2px rgba(0,0,0,.6)`,
        }}
      />
    </div>
  );
}

/** Rotary knob for pan (-1..1), vertical drag; double click centres it. */
export function PanKnob({
  value,
  onChange,
  color,
  disabled,
}: {
  value: number;
  onChange: (v: number) => void;
  color: string;
  disabled?: boolean;
}) {
  const latest = useRef(value);
  latest.current = value;
  const down = useDrag((dx, dy) => {
    latest.current = Math.max(-1, Math.min(1, latest.current + (dx - dy) / 90));
    onChange(latest.current);
  });
  const angle = value * 135;
  const r = 11;
  const arc = (a0: number, a1: number) => {
    const p = (a: number) => {
      const rad = ((a - 90) * Math.PI) / 180;
      return `${14 + r * Math.cos(rad)},${14 + r * Math.sin(rad)}`;
    };
    const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
    const sweep = a1 > a0 ? 1 : 0;
    return `M${p(a0)} A${r},${r} 0 ${large} ${sweep} ${p(a1)}`;
  };
  const text =
    Math.abs(value) < 0.02 ? "C" : `${value < 0 ? "S" : "D"}${Math.round(Math.abs(value) * 100)}`;
  return (
    <div
      className={`flex flex-col items-center gap-0.5 ${disabled ? "pointer-events-none opacity-35" : ""}`}
      title="Bilanciamento (doppio clic: centro)"
    >
      <svg
        width="28"
        height="28"
        className="cursor-ns-resize touch-none"
        onPointerDown={down}
        onDoubleClick={() => onChange(0)}
        role="slider"
        aria-label="Bilanciamento"
        aria-valuenow={Math.round(value * 100)}
      >
        <path
          d={arc(-135, 135)}
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="2.5"
          fill="none"
          strokeLinecap="round"
        />
        {Math.abs(value) > 0.005 && (
          <path
            d={arc(0, angle)}
            stroke={color}
            strokeWidth="2.5"
            fill="none"
            strokeLinecap="round"
            style={{ filter: `drop-shadow(0 0 3px ${color})` }}
          />
        )}
        <circle cx="14" cy="14" r="7.5" fill="#1d2f3c" stroke="rgba(255,255,255,0.12)" />
        <line
          x1="14"
          y1="14"
          x2={14 + 6 * Math.sin((angle * Math.PI) / 180)}
          y2={14 - 6 * Math.cos((angle * Math.PI) / 180)}
          stroke="#e8eff5"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
      <span className="tabular text-[9px] leading-none text-fog-500">{text}</span>
    </div>
  );
}

export function Toggle({
  on,
  onClick,
  children,
  title,
  activeStyle,
  disabled,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
  title: string;
  activeStyle: React.CSSProperties;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={`h-6 w-6 rounded-md text-[11px] font-bold transition-all duration-150 disabled:opacity-30 ${
        on
          ? ""
          : "bg-sea-700/70 text-fog-400 ring-1 ring-white/5 hover:bg-sea-600 hover:text-fog-100"
      }`}
      style={on ? activeStyle : undefined}
    >
      {children}
    </button>
  );
}

export function IconButton({
  onClick,
  title,
  children,
  className = "",
  disabled,
}: {
  onClick: () => void;
  title: string;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className={`grid place-items-center rounded-full text-fog-300 transition-all duration-150 hover:bg-white/6 hover:text-fog-100 active:scale-95 disabled:pointer-events-none disabled:opacity-30 ${className}`}
    >
      {children}
    </button>
  );
}
