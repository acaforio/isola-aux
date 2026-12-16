// One shared requestAnimationFrame loop for meters, playhead and timecode:
// these update 60 times a second without going through React state.
import { useEffect, useRef } from "react";

type Cb = (now: number) => void;
const subscribers = new Set<Cb>();
let running = false;

function loop(now: number): void {
  for (const cb of subscribers) cb(now);
  if (subscribers.size) requestAnimationFrame(loop);
  else running = false;
}

export function onFrame(cb: Cb): () => void {
  subscribers.add(cb);
  if (!running) {
    running = true;
    requestAnimationFrame(loop);
  }
  return () => subscribers.delete(cb);
}

/** Calls `cb` on every animation frame; always sees the latest closure. */
export function useFrame(cb: Cb): void {
  const ref = useRef(cb);
  useEffect(() => {
    ref.current = cb;
  });
  useEffect(() => onFrame((t) => ref.current(t)), []);
}
