import { describe, expect, it } from "vitest";
import { EVENT_ENDED, EngineCore, type StemData } from "./engine-core";

const SR = 44100;
const BLOCK = 128;

/** Stereo int16 stem: constant value or generator per frame. */
function stem(frames: number, left: (i: number) => number, right = left): StemData {
  const data = new Int16Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    data[i] = Math.round(left(i) * 32767);
    data[frames + i] = Math.round(right(i) * 32767);
  }
  return { data, frames };
}

/** Renders `frames` (or until the end) and returns the output plus the end event. */
function render(core: EngineCore, frames: number) {
  const L = new Float32Array(frames);
  const R = new Float32Array(frames);
  const bl = new Float32Array(BLOCK);
  const br = new Float32Array(BLOCK);
  let ended = false;
  for (let off = 0; off < frames; off += BLOCK) {
    const n = Math.min(BLOCK, frames - off);
    if (core.process(bl, br, n) === EVENT_ENDED) ended = true;
    L.set(bl.subarray(0, n), off);
    R.set(br.subarray(0, n), off);
  }
  return { L, R, ended };
}

const settle = SR * 0.05; // after fades and gain smoothing

describe("EngineCore", () => {
  it("is silent until play and sums stems at unity gain", () => {
    const core = new EngineCore(SR);
    core.load([stem(SR, () => 0.25), stem(SR, () => 0.125)]);
    expect(render(core, 512).L.every((v) => v === 0)).toBe(true);
    core.play();
    const { L, R } = render(core, SR / 2);
    expect(L[settle]).toBeCloseTo(0.375, 3);
    expect(R[settle]).toBeCloseTo(0.375, 3);
  });

  it("applies per-stem L/R gains (mute and balance) smoothly", () => {
    const core = new EngineCore(SR);
    core.load([stem(SR, () => 0.5), stem(SR, () => 0.25)]);
    core.play();
    render(core, settle);
    core.setGain(0, 0, 0); // mute stem 0
    core.setGain(1, 1, 0.5); // stem 1 panned left
    const { L, R } = render(core, SR / 4);
    // no jump: the first sample after the change is still close to the old value
    expect(L[0]).toBeGreaterThan(0.7);
    expect(L[5000]).toBeCloseTo(0.25, 3);
    expect(R[5000]).toBeCloseTo(0.125, 3);
  });

  it("ignores non-finite gains, master and rate (a NaN would silence the stretch forever)", () => {
    const core = new EngineCore(SR);
    core.load([stem(SR, () => 0.25)]);
    core.play();
    render(core, settle);
    core.setGain(0, Number.NaN, Number.POSITIVE_INFINITY);
    core.setMaster(Number.NaN);
    core.setRate(Number.NaN);
    core.seek(Number.NaN);
    const { L, R } = render(core, SR / 4);
    expect(L.every(Number.isFinite)).toBe(true);
    expect(R.every(Number.isFinite)).toBe(true);
    expect(L[5000]).toBeCloseTo(0.25, 3);
    expect(core.position).toBeGreaterThan(0);
    // a NaN seek while paused must not poison the position either
    const paused = new EngineCore(SR);
    paused.load([stem(SR, () => 0.25)]);
    paused.seek(Number.NaN);
    paused.play();
    expect(render(paused, SR / 4).L.every(Number.isFinite)).toBe(true);
  });

  it("plays to the end, reports it and keeps position monotonic", () => {
    const core = new EngineCore(SR);
    core.load([stem(SR, (i) => Math.sin(i / 20) * 0.5)]);
    core.play();
    let last = -1;
    let ended = false;
    for (let b = 0; b < (SR / BLOCK) * 1.2 && !ended; b++) {
      ended = render(core, BLOCK).ended;
      expect(core.position).toBeGreaterThanOrEqual(last);
      last = core.position;
    }
    expect(ended).toBe(true);
    expect(core.isPlaying).toBe(false);
  });

  it("seeks with a short fade and no clicks", () => {
    const ramp = (i: number) => (i < SR / 2 ? 0.5 : -0.5);
    const core = new EngineCore(SR);
    core.load([stem(SR, ramp)]);
    core.play();
    render(core, settle);
    core.seek(0.75);
    const { L } = render(core, SR * 0.05);
    let maxStep = 0;
    for (let i = 1; i < L.length; i++) maxStep = Math.max(maxStep, Math.abs(L[i]! - L[i - 1]!));
    expect(maxStep).toBeLessThan(0.01); // a hard jump would be 1.0
    expect(L[L.length - 1]).toBeCloseTo(-0.5, 2);
    expect(core.position).toBeGreaterThan(0.75);
  });

  it("pause fades out and stops advancing", () => {
    const core = new EngineCore(SR);
    core.load([stem(SR, () => 0.5)]);
    core.play();
    render(core, settle);
    core.pause();
    const { L } = render(core, SR * 0.02);
    expect(Math.abs(L[1]! - L[0]!)).toBeLessThan(0.01);
    expect(L[L.length - 1]).toBe(0);
    expect(core.isPlaying).toBe(false);
    const p = core.position;
    render(core, 1024);
    expect(core.position).toBe(p);
  });

  it("varispeed: rate 1.5 advances 1.5x and interpolates a sine cleanly", () => {
    const f = 441;
    const core = new EngineCore(SR);
    core.load([stem(SR * 2, (i) => 0.5 * Math.sin((2 * Math.PI * f * i) / SR))]);
    core.setRate(1.5);
    core.play();
    const { L } = render(core, SR / 2);
    expect(core.position).toBeCloseTo(0.75, 2);
    // compare with the ideal resampled sine after the fade-in
    let err = 0;
    for (let i = settle; i < settle + 2000; i++) {
      const ideal = 0.5 * Math.sin((2 * Math.PI * f * i * 1.5) / SR);
      err = Math.max(err, Math.abs(L[i]! - ideal));
    }
    expect(err).toBeLessThan(1e-3);
  });

  it("loop A-B jumps back to A", () => {
    const core = new EngineCore(SR);
    core.load([stem(SR * 2, () => 0.2)]);
    core.setLoop(0.5, 0.6);
    core.seek(0.5);
    core.play();
    render(core, SR * 0.35);
    expect(core.position).toBeGreaterThanOrEqual(0.5);
    expect(core.position).toBeLessThan(0.6);
  });

  it("loop A-B: seamless wrap (crossfade, no click) at any loop length", () => {
    const f = 220;
    const sine = (i: number) => 0.5 * Math.sin((2 * Math.PI * f * i) / SR);
    const core = new EngineCore(SR);
    core.load([stem(SR * 3, sine)]);
    core.setLoop(0.3, 0.7123); // not a whole number of periods: a hard jump would click
    core.seek(0.25);
    core.play();
    const { L } = render(core, SR * 2);
    // largest step between samples: a sine never exceeds 2*pi*f/SR * amplitude
    const sineStep = ((2 * Math.PI * f) / SR) * 0.5;
    let maxStep = 0;
    for (let i = settle; i < L.length - 1; i++)
      maxStep = Math.max(maxStep, Math.abs(L[i + 1]! - L[i]!));
    expect(maxStep).toBeLessThan(sineStep * 2.2);
    expect(core.position).toBeGreaterThanOrEqual(0.3);
    expect(core.position).toBeLessThan(0.7123);
  });

  it("loop A-B also wraps at 150% tempo", () => {
    const core = new EngineCore(SR);
    core.load([stem(SR * 3, () => 0.2)]);
    core.setRate(1.5);
    core.setLoop(1, 1.5);
    core.seek(1);
    core.play();
    render(core, SR * 2); // 3 s of song time: wraps several times
    expect(core.position).toBeGreaterThanOrEqual(1);
    expect(core.position).toBeLessThan(1.5);
  });

  it("loop A-B: a seek past B plays on; loop off when A = B", () => {
    const core = new EngineCore(SR);
    core.load([stem(SR * 3, () => 0.2)]);
    core.setLoop(0.3, 0.7);
    core.seek(0.8);
    core.play();
    render(core, SR * 0.2);
    expect(core.position).toBeGreaterThan(0.95);
    core.setLoop(0, 0);
    core.seek(0.5);
    render(core, SR * 0.5);
    expect(core.position).toBeGreaterThan(0.95);
  });

  it("reports per-stem peak levels and resets them on read", () => {
    const core = new EngineCore(SR);
    core.load([stem(SR, () => 0.5), stem(SR, () => 0)]);
    core.play();
    render(core, settle);
    const out = new Float32Array(8);
    core.readLevels(out);
    expect(out[0]).toBeCloseTo(0.5, 2);
    expect(out[1]).toBe(0);
    core.readLevels(out);
    expect(out[0]).toBe(0);
  });

  it("plays a 5-minute, 5-stem song continuously to the end", () => {
    const frames = SR * 300;
    // periodic signals from a small table: building 66 M samples with sin() is slow
    const table = Float32Array.from(
      { length: 400 },
      (_, i) => 0.1 * Math.sin((2 * Math.PI * i) / 400),
    );
    const stems = Array.from({ length: 5 }, (_, s) =>
      stem(frames, (i) => table[(i * (s + 1)) % 400]!),
    );
    const core = new EngineCore(SR);
    core.load(stems);
    core.play();
    const L = new Float32Array(BLOCK);
    const R = new Float32Array(BLOCK);
    let blocks = 0;
    let ended = false;
    let silentBlocks = 0;
    while (!ended && blocks < (frames / BLOCK) * 1.01) {
      ended = core.process(L, R, BLOCK) === EVENT_ENDED;
      blocks++;
      if (!ended && blocks > 100) {
        let peak = 0;
        for (let i = 0; i < BLOCK; i++) peak = Math.max(peak, Math.abs(L[i]!));
        if (!(peak > 0) || !Number.isFinite(peak)) silentBlocks++;
      }
    }
    expect(ended).toBe(true);
    expect(silentBlocks).toBe(0);
    expect(blocks * BLOCK).toBeGreaterThanOrEqual(frames - 4);
  }, 60_000);
});

describe("EngineCore metronome track", () => {
  /** A 1-sample-wide impulse sound: its onset in the output is easy to find. */
  const impulse = (v: number) => {
    const s = new Float32Array(64);
    s[0] = v;
    s[1] = v;
    return s;
  };
  const silent = (sec: number) => stem(Math.round(SR * sec), () => 0);
  /** Output frames where a click starts (value jumps from ~0). */
  const onsets = (L: Float32Array) => {
    const out: number[] = Math.abs(L[0]!) > 0.05 ? [0] : [];
    for (let i = 1; i < L.length; i++)
      if (Math.abs(L[i]!) > 0.05 && Math.abs(L[i - 1]!) < 0.05) out.push(i);
    return out;
  };
  const setup = (sec = 4) => {
    const core = new EngineCore(SR);
    core.load([silent(sec)]);
    core.setClickSounds(impulse(0.5), impulse(0.9));
    core.setClicks(Float64Array.from([0.5, 1, 1.5, 2]), Uint8Array.from([1, 0, 0, 2]));
    return core;
  };

  it("clicks at their song times, accent louder, subdivision softer", () => {
    const core = setup();
    core.play();
    const { L } = render(core, SR * 2.5);
    expect(onsets(L)).toEqual([0.5, 1, 1.5, 2].map((t) => t * SR));
    expect(L[0.5 * SR]).toBeCloseTo(0.9, 2);
    expect(L[1 * SR]).toBeCloseTo(0.5, 2);
    expect(L[2 * SR]).toBeCloseTo(0.5 * 0.55, 2);
  });

  it("follows the tempo: at 2x the same clicks come twice as fast", () => {
    const core = setup();
    core.setRate(2);
    core.play();
    const { L } = render(core, SR * 1.2);
    expect(onsets(L)).toEqual([0.25, 0.5, 0.75, 1].map((t) => t * SR));
  });

  it("mute (track gain 0) silences the clicks but not the song", () => {
    const core = new EngineCore(SR);
    core.load([stem(SR * 2, () => 0.1)]);
    core.setClickSounds(impulse(0.5), impulse(0.5));
    core.setClicks(Float64Array.from([0.5]), Uint8Array.from([0]));
    core.setGain(7, 0, 0);
    core.play();
    const { L } = render(core, SR);
    expect(L[0.5 * SR]).toBeCloseTo(0.1, 3);
    expect(core.levels[7]).toBeLessThan(1e-6);
  });

  it("clicks again after a seek back and on A after a loop wrap", () => {
    const core = setup();
    core.setLoop(1, 1.75); // A on a click
    core.seek(0.9);
    core.play();
    const { L } = render(core, Math.round(SR * 1.6));
    // 1.0 and 1.5, then the loop restarts at 1.0: 1.0 and 1.5 again
    expect(onsets(L).map((f) => Math.round((f / SR) * 100) / 100)).toEqual([0.1, 0.6, 0.85, 1.35]);
  });

  it("count-in: one bar of clicks, then the song starts on the next beat", () => {
    const core = setup();
    core.seek(0.4); // next beat at 0.5
    core.startCountIn(4, 0.5, 0.1, 1);
    core.play();
    expect(core.isCounting).toBe(true);
    const { L } = render(core, SR * 2.5);
    const t = onsets(L).map((f) => Math.round((f / SR) * 1000) / 1000);
    // count clicks every 0.5 s (first accented), pre-roll 4*0.5-0.1 = 1.9 s,
    // then the song's click at 0.5 arrives 0.1 s later: 2.0 s, still on the pulse
    expect(t.slice(0, 5)).toEqual([0, 0.5, 1, 1.5, 2]);
    expect(L[0]).toBeCloseTo(0.9, 2); // first count click accented, not swallowed by the fade-in
    expect(core.isCounting).toBe(false);
    expect(core.position).toBeGreaterThan(0.4);
  });

  it("a seek cancels the count-in", () => {
    const core = setup();
    core.startCountIn(4, 0.5, 0, 1);
    core.play();
    render(core, 1000);
    core.seek(1);
    expect(core.isCounting).toBe(false);
  });
});
