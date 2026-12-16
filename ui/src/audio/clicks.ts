// Metronome sounds, synthesised in code (no sample files). Rendered once on the page
// and handed to the engine worklet; the accent is the same sound, higher and louder.
import type { ClickSound } from "../lib/metronome";

export interface ClickSamples {
  normal: Float32Array;
  accent: Float32Array;
}

type Voice = (t: number, accent: boolean) => number;

/** Deterministic white noise (same click every time). */
function noise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2147483648 - 1;
  };
}

const TAU = 2 * Math.PI;

function voices(sound: ClickSound): { length: number; voice: Voice } {
  switch (sound) {
    case "woodblock":
      return {
        length: 0.07,
        voice: (t, a) => {
          const f = a ? 1500 : 1100;
          const env = Math.exp(-t / 0.011);
          return env * (Math.sin(TAU * f * t) + 0.35 * Math.sin(TAU * f * 2.7 * t));
        },
      };
    case "click": {
      const rnd = noise(7);
      return {
        length: 0.02,
        voice: (t, a) => {
          const env = Math.exp(-t / 0.0022);
          return env * (0.6 * rnd() + Math.sin(TAU * (a ? 4200 : 3000) * t));
        },
      };
    }
    case "beep":
      return {
        length: 0.06,
        voice: (t, a) => {
          const env = Math.min(1, t / 0.002, (0.06 - t) / 0.01);
          return Math.max(0, env) * Math.sin(TAU * (a ? 1320 : 880) * t);
        },
      };
    case "cowbell":
      return {
        length: 0.16,
        voice: (t, a) => {
          const k = a ? 1.26 : 1;
          const env = Math.exp(-t / 0.045) * Math.min(1, t / 0.001);
          const sq = (f: number) =>
            Math.sin(TAU * f * t) + Math.sin(3 * TAU * f * t) / 3 + Math.sin(5 * TAU * f * t) / 5;
          return env * 0.5 * (sq(545 * k) + sq(815 * k));
        },
      };
  }
}

export function renderClick(sound: ClickSound, sampleRate: number): ClickSamples {
  const { length, voice } = voices(sound);
  const n = Math.ceil(length * sampleRate);
  const render = (accent: boolean, peak: number) => {
    const out = new Float32Array(n);
    let max = 0;
    for (let i = 0; i < n; i++) {
      const v = voice(i / sampleRate, accent);
      out[i] = v;
      max = Math.max(max, Math.abs(v));
    }
    const k = max > 0 ? peak / max : 0;
    for (let i = 0; i < n; i++) out[i]! *= k;
    // the last samples fade to 0: no click when the sound is cut
    const tail = Math.min(n, Math.round(0.002 * sampleRate));
    for (let i = 0; i < tail; i++) out[n - 1 - i]! *= i / tail;
    return out;
  };
  return { normal: render(false, 0.45), accent: render(true, 0.65) };
}
