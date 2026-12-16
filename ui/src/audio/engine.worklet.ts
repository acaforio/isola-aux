// AudioWorklet wrapper around EngineCore. Bundled by Vite as a separate module.
// Messages in:  load | gain | master | rate | play | pause | seek | loop |
//               clicks | clickSounds | clickStep
// Messages out: ready | tick (position + levels, ~20/s) | ended
import { EVENT_ENDED, EngineCore, MAX_STEMS, type StemData } from "./engine-core";

declare const sampleRate: number;
declare const currentTime: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: unknown): void;

export type EngineMessage =
  | { type: "load"; stems: StemData[] }
  | { type: "gain"; index: number; left: number; right: number }
  | { type: "master"; value: number }
  | { type: "rate"; value: number }
  | { type: "play"; countIn?: CountInMessage }
  | { type: "pause" }
  | { type: "seek"; seconds: number }
  | { type: "loop"; start: number; end: number }
  | { type: "clicks"; times: Float64Array; kinds: Uint8Array }
  | { type: "clickSounds"; normal: Float32Array; accent: Float32Array }
  | { type: "clickStep"; value: number }
  | { type: "crash" };

export interface CountInMessage {
  beats: number;
  interval: number;
  offset: number;
  gain: number;
}

export interface EngineTick {
  type: "tick";
  position: number;
  time: number;
  playing: boolean;
  /** Count-in in progress: the position holds. */
  counting: boolean;
  levels: Float32Array;
}

const TICK_FRAMES = 2048;

class IsolaEngineProcessor extends AudioWorkletProcessor {
  private readonly core = new EngineCore(sampleRate);
  private readonly levels = new Float32Array(MAX_STEMS);
  private sinceTick = 0;
  private wasPlaying = false;
  private crash = false;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<EngineMessage>) => this.onMessage(e.data);
    this.port.postMessage({ type: "ready" });
  }

  private onMessage(m: EngineMessage): void {
    const c = this.core;
    switch (m.type) {
      case "load":
        c.load(m.stems);
        this.port.postMessage({
          type: "loaded",
          duration: c.duration,
          stems: c.stemCount,
        });
        break;
      case "gain":
        c.setGain(m.index, m.left, m.right);
        break;
      case "master":
        c.setMaster(m.value);
        break;
      case "rate":
        c.setRate(m.value);
        break;
      case "play":
        if (m.countIn) {
          const k = m.countIn;
          c.startCountIn(k.beats, k.interval, k.offset, k.gain);
        }
        c.play();
        break;
      case "clicks":
        c.setClicks(m.times, m.kinds);
        break;
      case "clickSounds":
        c.setClickSounds(m.normal, m.accent);
        break;
      case "clickStep":
        c.setClickStep(m.value);
        break;
      case "pause":
        c.pause();
        break;
      case "seek":
        c.seek(m.seconds);
        this.report();
        break;
      case "loop":
        c.setLoop(m.start, m.end);
        break;
      case "crash": // test hook for the recovery path
        this.crash = true;
        break;
    }
  }

  private report(): void {
    this.core.readLevels(this.levels);
    this.port.postMessage({
      type: "tick",
      position: this.core.position,
      time: currentTime,
      playing: this.core.isPlaying,
      counting: this.core.isCounting,
      levels: this.levels,
    });
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (this.crash) throw new Error("simulated engine crash");
    const out = outputs[0]!;
    const L = out[0]!;
    const R = out[1] ?? L;
    const n = L.length;
    const ev = this.core.process(L, R, n);
    if (ev === EVENT_ENDED) {
      this.report();
      this.port.postMessage({ type: "ended" });
    }
    const playing = this.core.isPlaying;
    this.sinceTick += n;
    if ((playing || this.wasPlaying) && this.sinceTick >= TICK_FRAMES) {
      this.sinceTick = 0;
      this.report();
    }
    this.wasPlaying = playing;
    return true;
  }
}

registerProcessor("isola-engine", IsolaEngineProcessor);
