// Whole chain, offline: EngineCore (varispeed) -> the real Signalsmith Stretch worklet
// processor (WASM, run in Node with a minimal AudioWorklet shim), with the same pitch
// correction as AudioEngine. Checks the Phase 3 requirements objectively:
// tempo 50%/150% keeps the pitch, ±12 semitones and tuning move it as expected.
// Phase 4: the metronome clicks stay on the music's beats and keep their own pitch.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { totalSemitones } from "../lib/tempo";
import { EngineCore } from "./engine-core";

const SR = 44100;
const BLOCK = 128;

interface Proc {
  wasmReady: boolean;
  port: { onmessage: (e: { data: unknown[] }) => void };
  process(inputs: Float32Array[][], outputs: Float32Array[][], params: object): boolean;
}
let Processor: new (opts: object) => Proc;

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  g.sampleRate = SR;
  g.currentTime = 0;
  g.AudioWorkletProcessor = class {
    port = { postMessage() {}, onmessage: null };
  };
  g.registerProcessor = (_name: string, ctor: typeof Processor) => {
    Processor = ctor;
  };
  const file = path.resolve("node_modules/signalsmith-stretch/SignalsmithStretch.mjs");
  await import(/* @vite-ignore */ pathToFileURL(file).href);
});

async function makeStretch(): Promise<Proc> {
  const p = new Processor({ numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
  while (!p.wasmReady) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 5));
  return p;
}

/** Stereo int16 stem from a mono generator. */
function stemOf(frames: number, f: (i: number) => number) {
  const data = new Int16Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    const v = Math.round(32767 * f(i));
    data[i] = v;
    data[frames + i] = v;
  }
  return { data, frames };
}

/** Runs the engine (already loaded and set up) through the stretch; returns the left output. */
async function chain(core: EngineCore, rate: number, shift: number, seconds: number) {
  core.setRate(rate);
  core.setClickStep(rate * Math.pow(2, -shift / 12)); // as AudioEngine.clickStep
  core.play();
  const stretch = await makeStretch();
  // same correction as AudioEngine.applyPitch
  const semis = shift - 12 * Math.log2(rate);
  stretch.port.onmessage({ data: [1, "schedule", { active: true, semitones: semis }] });

  const inL = new Float32Array(BLOCK);
  const inR = new Float32Array(BLOCK);
  const outL = new Float32Array(BLOCK);
  const outR = new Float32Array(BLOCK);
  const out = new Float32Array(Math.round(SR * seconds));
  const g = globalThis as unknown as Record<string, number>;
  for (let off = 0; off < out.length; off += BLOCK) {
    core.process(inL, inR, BLOCK);
    stretch.process([[inL, inR]], [[outL, outR]], {});
    g.currentTime! += BLOCK / SR;
    out.set(outL.subarray(0, Math.min(BLOCK, out.length - off)), off);
  }
  return out;
}

/** Rising zero crossings -> frequency, over out[from, to). */
function frequency(out: Float32Array, from: number, to = out.length): number {
  let crossings = 0;
  let first = -1;
  let last = -1;
  for (let i = from + 1; i < to; i++) {
    if (out[i - 1]! < 0 && out[i]! >= 0) {
      const t = i - 1 + out[i - 1]! / (out[i - 1]! - out[i]!);
      if (first < 0) first = t;
      last = t;
      crossings++;
    }
  }
  return ((crossings - 1) * SR) / (last - first);
}

/** Renders `seconds` of a 440 Hz sine through the chain; returns the output frequency. */
async function measure(rate: number, shift: number, seconds = 3): Promise<number> {
  const core = new EngineCore(SR);
  core.load([stemOf(SR * 8, (i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / SR))]);
  const out = await chain(core, rate, shift, seconds);
  // after 1 s: latency and fades settled
  return frequency(out, SR);
}

describe("catena tempo/tonalità (motore + Signalsmith Stretch)", () => {
  it("tempo 50% and 150%: the pitch does not change", async () => {
    expect(Math.abs((await measure(1.5, 0)) / 440 - 1)).toBeLessThan(0.01);
    expect(Math.abs((await measure(0.5, 0)) / 440 - 1)).toBeLessThan(0.01);
  });

  it("±12 semitones: one octave up or down", async () => {
    expect(Math.abs((await measure(1, 12)) / 880 - 1)).toBeLessThan(0.01);
    expect(Math.abs((await measure(1, -12)) / 220 - 1)).toBeLessThan(0.01);
    // together with a tempo change
    expect(Math.abs((await measure(0.75, 2)) / (440 * 2 ** (2 / 12)) - 1)).toBeLessThan(0.01);
  });

  it("tuning 432 Hz: the A moves from 440 to 432", async () => {
    expect(Math.abs((await measure(1, totalSemitones(0, 432))) / 432 - 1)).toBeLessThan(0.005);
  });
});

describe("metronomo nella catena (Fase 4)", () => {
  /** 60 ms of a 1 kHz sine with a Hann window: same shape for the music and the click. */
  const BURST = Math.round(0.06 * SR);
  const burst = (i: number) =>
    i >= 0 && i < BURST
      ? 0.5 * Math.sin((2 * Math.PI * 1000 * i) / SR) * Math.sin((Math.PI * i) / BURST) ** 2
      : 0;
  const BEATS = [0.5, 1, 1.5, 2, 2.5, 3];

  /** Output time (s) where each burst rises above half of its peak. */
  function onsets(out: Float32Array): number[] {
    const env = new Float32Array(out.length);
    let e = 0;
    for (let i = 0; i < out.length; i++) env[i] = e = Math.max(Math.abs(out[i]!), e * 0.999);
    const peak = env.reduce((m, v) => Math.max(m, v), 0);
    const res: number[] = [];
    for (let i = 1; i < env.length; i++) {
      const last = res.length ? res[res.length - 1]! : -1;
      // one onset per burst: the stretched burst may ripple around the threshold
      if (env[i]! >= peak * 0.5 && env[i - 1]! < peak * 0.5 && i / SR - last > 0.25)
        res.push(i / SR);
    }
    return res;
  }

  async function render(rate: number, shift: number, clicks: boolean) {
    const core = new EngineCore(SR);
    const frames = SR * 5;
    core.load([
      stemOf(frames, (i) => BEATS.reduce((v, t) => v + burst(i - Math.round(t * SR)), 0)),
    ]);
    const sound = Float32Array.from({ length: BURST }, (_, i) => burst(i));
    core.setClickSounds(sound, sound);
    core.setClicks(Float64Array.from(BEATS), new Uint8Array(BEATS.length));
    core.setGain(clicks ? 0 : 7, 0, 0); // only the clicks, or only the music
    return chain(core, rate, shift, 6 / rate);
  }

  it("clicks fall on the music's beats at 75% tempo and +3 semitones", async () => {
    const music = onsets(await render(0.75, 3, false));
    const click = onsets(await render(0.75, 3, true));
    expect(click.length).toBe(BEATS.length);
    expect(music.length).toBe(BEATS.length);
    for (let i = 0; i < BEATS.length; i++) {
      expect(Math.abs(click[i]! - music[i]!)).toBeLessThan(0.008);
      // and they are spaced as the slowed-down song: 0.5 s / 0.75
      if (i > 0) expect(click[i]! - click[i - 1]!).toBeCloseTo(0.5 / 0.75, 2);
    }
  });

  it("the click keeps its pitch at 50% tempo and with +5 semitones", async () => {
    for (const [rate, shift] of [
      [0.5, 0],
      [1, 5],
    ] as const) {
      const out = await render(rate, shift, true);
      const t = onsets(out)[2]!;
      const from = Math.round(t * SR);
      const f = frequency(out, from, from + Math.round((0.03 / rate) * SR));
      expect(Math.abs(f / 1000 - 1)).toBeLessThan(0.03);
    }
  });
});
