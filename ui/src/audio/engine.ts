// Main-thread side of the audio engine.
// Graph: [isola-engine worklet: stems + metronome x gains, varispeed] -> [ONE Signalsmith Stretch] -> out
//                                                                   \-> analyser (watchdog)
// Requirements from Phase 1 tests (DECISIONI): one in-memory copy of the stems (int16,
// transferred to the worklet), empty stems skipped, automatic recovery after a
// processor error or a suspended AudioContext.
// Watchdog (Phase 2 fix): if the engine is producing sound but the output is silent or
// not finite (a NaN poisons the stretch forever), the graph is rebuilt; if that does not
// help, or the audio device changes/fails, the whole AudioContext is recreated.
import SignalsmithStretch, { type StretchNode } from "signalsmith-stretch";
import { api } from "../lib/api";
import type { ClickSamples } from "./clicks";
import { CLICK_TRACK } from "./engine-core";
import type { CountInMessage, EngineMessage, EngineTick } from "./engine.worklet";
import workletUrl from "./engine.worklet.ts?worker&url";

export const SAMPLE_RATE = 44100;

export type EngineStatus = "spento" | "pronto" | "ripristino" | "errore";

export interface EngineEvents {
  tick?: (t: { levels: Float32Array; playing: boolean }) => void;
  ended?: () => void;
  status?: (s: EngineStatus, message?: string) => void;
  /** Diagnostic lines (written to logs/app.log by the app). */
  log?: (msg: string) => void;
}

export interface OutputProbe {
  /** RMS of the last ~46 ms at the output of the stretch. */
  rms: number;
  /** true if the output contains NaN or infinity. */
  nonFinite: boolean;
  /** Loudest stem level reported by the engine worklet at the last tick. */
  engineLevel: number;
  /** Loudest stem level whose sound should now be inside the probe window. */
  expectedLevel: number;
  state: string;
  playing: boolean;
}

interface Loaded {
  songId: string;
  tracks: string[];
  duration: number;
}

/**
 * A song whose tracks are already downloaded but not yet in the engine (playlist: the next
 * song is prepared while the current one plays, then swapped in at once). Its buffers move
 * to the audio thread on `swap`, so it can be used only once.
 */
export interface PreparedSong {
  songId: string;
  tracks: string[];
  duration: number;
  stems: Array<{ data: Int16Array; frames: number }>;
  used: boolean;
}

const WATCHDOG_MS = 500;
/** Engine level above which the output must not be silent (-60 dBFS peak). */
const AUDIBLE_LEVEL = 1e-3;
/** Output RMS below this counts as silence (-100 dBFS). */
const SILENT_RMS = 1e-5;
/** Consecutive faulty checks before repairing (2 s). */
const SILENT_CHECKS = 4;
/** Output window of the probe: ~0.74 s, longer than the gaps between drum hits. */
const PROBE_FRAMES = 32768;
/**
 * Engine levels compared with the output: ticks between 0.6 s and 0.25 s ago. Their
 * sound has passed the stretch (latency < 0.25 s) and is inside the probe window.
 */
const LEVEL_WINDOW = { from: 0.6, to: 0.25 };

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private stretch: StretchNode | null = null;
  private analyser: AnalyserNode | null = null;
  private probeBuf = new Float32Array(PROBE_FRAMES);
  private loaded: Loaded | null = null;
  private loadAbort: AbortController | null = null;
  private recovering = false;
  private stretchLatency = 0;

  // last known state, re-applied after a rebuild
  private gains: Array<{ left: number; right: number }> = [];
  private master = 1;
  private rate = 1;
  private semitones = 0;
  private loop = { start: 0, end: 0 };
  private clicks: { times: Float64Array; kinds: Uint8Array } | null = null;
  private clickSounds: ClickSamples | null = null;
  private clickGain = { left: 0, right: 0 };
  /** Position held during the count-in (the song has not started yet). */
  private countHold = -1;
  /** Audio time of the last loop wrap seen in the ticks. */
  private wrapTime = -1;
  private wantPlaying = false;
  private last = { position: 0, time: 0, playing: false };
  private lastLevel = 0;
  /** Recent (audio time, loudest stem) pairs from the worklet ticks. */
  private levelHistory: Array<{ time: number; level: number }> = [];

  // watchdog
  /** Set to false (tests/diagnostics) to observe a fault without repairing it. */
  watchdog = true;
  private silentChecks = 0;
  private lastRepair = 0;
  private watchTimer: ReturnType<typeof setInterval> | null = null;
  private deviceListener = false;

  constructor(private readonly on: EngineEvents = {}) {}

  get duration(): number {
    return this.loaded?.duration ?? 0;
  }
  get playing(): boolean {
    return this.wantPlaying;
  }
  get context(): AudioContext | null {
    return this.ctx;
  }

  private log(msg: string): void {
    this.on.log?.(`audio: ${msg}`);
  }

  private post(m: EngineMessage, transfer: Transferable[] = []): void {
    this.node?.port.postMessage(m, transfer);
  }

  private async ensureGraph(): Promise<void> {
    if (!this.ctx) {
      const ctx = new AudioContext({
        sampleRate: SAMPLE_RATE,
        latencyHint: "playback",
      });
      this.ctx = ctx;
      ctx.onstatechange = () => {
        if (ctx !== this.ctx) return;
        const st = ctx.state as string;
        if (st !== "running") this.log(`contesto ${st}`);
        if (st !== "running" && st !== "closed" && this.wantPlaying) void ctx.resume();
      };
      // Chromium fires "error" when the output device fails (newer versions only)
      ctx.addEventListener("error", () => {
        if (ctx === this.ctx) void this.recover("errore del dispositivo audio", true);
      });
      await ctx.audioWorklet.addModule(workletUrl);
      this.watchDevices();
    }
    if (this.node) return;
    const ctx = this.ctx;
    const node = new AudioWorkletNode(ctx, "isola-engine", {
      numberOfInputs: 0,
      outputChannelCount: [2],
    });
    node.onprocessorerror = () => void this.recover("errore nel motore audio");
    node.port.onmessage = (e: MessageEvent) => this.onMessage(e.data as { type: string });
    const stretch = await SignalsmithStretch(ctx);
    stretch.onprocessorerror = () => void this.recover("errore nel modulo tempo/tonalità");
    const analyser = ctx.createAnalyser();
    analyser.fftSize = this.probeBuf.length;
    node.connect(stretch).connect(ctx.destination);
    stretch.connect(analyser);
    await stretch.start();
    // remote call: resolves with the live-mode latency in seconds
    this.stretchLatency = Number(await stretch.latency()) || 0;
    this.node = node;
    this.stretch = stretch;
    this.analyser = analyser;
    this.applyPitch();
    this.watchTimer ??= setInterval(() => this.checkOutput(), WATCHDOG_MS);
  }

  private watchDevices(): void {
    const md = navigator.mediaDevices as MediaDevices | undefined;
    if (this.deviceListener || !md?.addEventListener) return;
    this.deviceListener = true;
    md.addEventListener("devicechange", () => {
      this.log("dispositivi audio cambiati");
      // the old context may now be bound to a device that no longer exists
      if (this.wantPlaying) void this.recover("cambio del dispositivo audio", true);
      else this.staleContext = true;
    });
  }
  private staleContext = false;

  private onMessage(m: { type: string }): void {
    if (m.type === "tick") {
      const t = m as EngineTick;
      if (t.playing && this.last.playing && t.position < this.last.position) this.wrapTime = t.time;
      if (t.counting) this.countHold = t.position;
      this.last = { position: t.position, time: t.time, playing: t.playing };
      let max = 0;
      for (const v of t.levels) if (v > max) max = v;
      this.lastLevel = max;
      this.levelHistory.push({ time: t.time, level: max });
      if (this.levelHistory.length > 40) this.levelHistory.shift();
      this.on.tick?.({ levels: t.levels, playing: t.playing });
    } else if (m.type === "ended") {
      this.wantPlaying = false;
      this.on.ended?.();
    }
  }

  /** Measures what is actually leaving the stretch right now. */
  probe(): OutputProbe {
    let rms = 0;
    let nonFinite = false;
    const a = this.analyser;
    if (a) {
      const buf = this.probeBuf;
      a.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) {
        if (!Number.isFinite(v)) nonFinite = true;
        else sum += v * v;
      }
      rms = Math.sqrt(sum / buf.length);
    }
    return {
      rms,
      nonFinite,
      engineLevel: this.lastLevel,
      expectedLevel: this.expectedLevel(),
      state: this.ctx?.state ?? "spento",
      playing: this.wantPlaying && this.last.playing,
    };
  }

  private expectedLevel(): number {
    const now = this.ctx?.currentTime ?? 0;
    let max = 0;
    for (const h of this.levelHistory) {
      const age = now - h.time;
      if (age <= LEVEL_WINDOW.from && age >= LEVEL_WINDOW.to && h.level > max) max = h.level;
    }
    return max;
  }

  private checkOutput(): void {
    if (!this.watchdog || this.recovering || !this.analyser) return;
    const p = this.probe();
    if (!p.playing) {
      this.silentChecks = 0;
      return;
    }
    const broken = p.nonFinite || (p.expectedLevel > AUDIBLE_LEVEL && p.rms < SILENT_RMS);
    if (!broken) {
      this.silentChecks = 0;
      return;
    }
    if (!p.nonFinite && ++this.silentChecks < SILENT_CHECKS) return;
    this.silentChecks = 0;
    // a second fault shortly after a repair: rebuild the AudioContext too
    const hard = performance.now() - this.lastRepair < 20_000;
    this.lastRepair = performance.now();
    this.log(
      `uscita ${p.nonFinite ? "non valida (NaN)" : "muta"} con il motore attivo ` +
        `(livello ${p.expectedLevel.toFixed(4)}, rms ${p.rms.toExponential(1)}): ripristino${hard ? " completo" : ""}`,
    );
    void this.recover(p.nonFinite ? "segnale non valido" : "uscita audio muta", hard);
  }

  /**
   * Downloads the tracks of a song without touching what is playing. Nothing is sent to
   * the audio thread until `swap` (or `load`).
   */
  async prepare(
    songId: string,
    tracks: string[],
    signal?: AbortSignal,
    onProgress?: (p: number) => void,
  ): Promise<PreparedSong> {
    const stems: PreparedSong["stems"] = [];
    let done = 0;
    for (const t of tracks) {
      const pcm = await api.pcm(songId, t, signal);
      if (pcm.sampleRate !== SAMPLE_RATE) throw new Error(`frequenza inattesa ${pcm.sampleRate}`);
      stems.push({ data: pcm.data, frames: pcm.frames });
      onProgress?.(++done / Math.max(1, tracks.length));
    }
    if (signal?.aborted) throw new DOMException("annullato", "AbortError");
    const duration = stems.reduce((m, s) => Math.max(m, s.frames), 0) / SAMPLE_RATE;
    return { songId, tracks, duration, stems, used: false };
  }

  /** Loads the given tracks (already filtered: no empty stems). */
  async load(songId: string, tracks: string[], onProgress?: (p: number) => void): Promise<number> {
    this.loadAbort?.abort();
    const abort = new AbortController();
    this.loadAbort = abort;
    this.pause();
    if (this.staleContext) await this.dropContext();
    await this.ensureGraph();
    const prepared = await this.prepare(songId, tracks, abort.signal, onProgress);
    if (abort.signal.aborted) throw new DOMException("annullato", "AbortError");
    this.install(prepared);
    return prepared.duration;
  }

  /**
   * Puts a prepared song in the engine at once, paused at 0 (the downloads were done
   * before). Used to go from one playlist song to the next without waiting.
   */
  async swap(prepared: PreparedSong): Promise<number> {
    if (prepared.used) throw new Error("brano già passato al motore audio");
    this.loadAbort?.abort();
    this.loadAbort = null;
    this.pause();
    if (this.staleContext) await this.dropContext();
    await this.ensureGraph();
    this.install(prepared);
    return prepared.duration;
  }

  private install(prepared: PreparedSong): void {
    const { songId, tracks, stems, duration } = prepared;
    prepared.used = true;
    this.gains = tracks.map((_, i) => this.gains[i] ?? { left: 1, right: 1 });
    // transfer: the buffers move to the audio thread, no copy stays here
    this.post(
      { type: "load", stems },
      stems.map((s) => s.data.buffer),
    );
    this.loaded = { songId, tracks, duration };
    this.last = { position: 0, time: 0, playing: false };
    this.levelHistory = [];
    this.gains.forEach((g, i) => this.post({ type: "gain", index: i, ...g }));
    this.post({ type: "master", value: this.master });
    this.post({ type: "rate", value: this.rate });
    this.post({ type: "loop", ...this.loop });
    this.post({ type: "gain", index: CLICK_TRACK, ...this.clickGain });
    if (this.clicks) this.post({ type: "clicks", ...this.clicks });
    if (this.clickSounds) this.post({ type: "clickSounds", ...this.clickSounds });
    this.post({ type: "clickStep", value: this.clickStep() });
  }

  /** `countIn`: one bar of clicks before the song starts (see lib/metronome countInAt). */
  async play(countIn?: CountInMessage): Promise<void> {
    if (!this.loaded || !this.ctx) return;
    if (this.staleContext) {
      // the device changed while paused: start again on a fresh context
      this.wantPlaying = true;
      await this.recover("cambio del dispositivo audio", true);
      return;
    }
    this.wantPlaying = true;
    if (this.ctx.state !== "running") await this.ctx.resume();
    if (this.last.position >= this.duration - 0.05) this.seek(0);
    if (countIn) this.countHold = this.last.position;
    this.post({ type: "play", countIn });
  }

  pause(): void {
    this.wantPlaying = false;
    this.countHold = -1;
    this.last = { ...this.last, position: this.position(), playing: false };
    this.post({ type: "pause" });
  }

  seek(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    const s = Math.max(0, Math.min(seconds, this.duration));
    this.countHold = -1;
    this.last = {
      position: s,
      time: this.ctx?.currentTime ?? 0,
      playing: this.last.playing,
    };
    this.post({ type: "seek", seconds: s });
  }

  setTrackGain(index: number, left: number, right: number): void {
    this.gains[index] = { left, right };
    this.post({ type: "gain", index, left, right });
  }

  /** Metronome track gains (mute/solo/volume/pan already applied). */
  setClickGain(left: number, right: number): void {
    this.clickGain = { left, right };
    this.post({ type: "gain", index: CLICK_TRACK, left, right });
  }

  /** Click times (seconds of the song) and kinds; null removes the metronome track. */
  setClicks(clicks: { times: Float64Array; kinds: Uint8Array } | null): void {
    this.clicks = clicks;
    const empty = { times: new Float64Array(0), kinds: new Uint8Array(0) };
    this.post({ type: "clicks", ...(clicks ?? empty) });
  }

  setClickSounds(samples: ClickSamples): void {
    this.clickSounds = samples;
    this.post({ type: "clickSounds", ...samples });
  }

  setMaster(value: number): void {
    this.master = value;
    this.post({ type: "master", value });
  }

  /** Loop A-B in seconds; start >= end turns it off. */
  setLoop(start: number, end: number): void {
    this.loop = { start, end };
    this.post({ type: "loop", start, end });
  }

  /**
   * Tempo and pitch move together (DECISIONI: atomic update of rate + semitones).
   * `semitones` may be fractional (tuning in cents).
   */
  setTempoPitch(rate: number, semitones: number): void {
    this.rate = rate;
    this.semitones = semitones;
    this.post({ type: "rate", value: rate });
    this.post({ type: "clickStep", value: this.clickStep() });
    this.applyPitch();
  }

  /**
   * The stretch shifts everything by (semitones - 12*log2(rate)). Reading the click
   * samples at rate * 2^(-semitones/12) cancels that: the metronome keeps its own pitch
   * at any tempo and key (it only gets a little longer when slowed down).
   */
  private clickStep(): number {
    return this.rate * Math.pow(2, -this.semitones / 12);
  }

  private applyPitch(): void {
    // varispeed shifts the pitch by 12*log2(rate): compensate, then add the user's shift
    void this.stretch?.schedule({
      active: true,
      semitones: this.semitones - 12 * Math.log2(this.rate),
    });
  }

  private latency(): number {
    const ctx = this.ctx;
    if (!ctx) return 0;
    return this.stretchLatency + (ctx.outputLatency || ctx.baseLatency || 0);
  }

  /** Position the listener is hearing now (compensated for output and stretch latency). */
  position(): number {
    const { position, time, playing } = this.last;
    if (!playing || !this.ctx || !this.wantPlaying) return position;
    if (this.countHold >= 0) {
      // count-in: hold until the song itself is heard (latency included)
      const p = position + (this.ctx.currentTime - time - this.latency()) * this.rate;
      if (p <= this.countHold || position === this.countHold) return this.countHold;
      this.countHold = -1;
    }
    let p = position + (this.ctx.currentTime - time - this.latency()) * this.rate;
    // inside a loop the extrapolation wraps like the engine does (A..B)
    const { start, end } = this.loop;
    const len = end - start;
    if (len >= 0.05 && position >= start && position < end) {
      if (p >= end)
        p -= len; // the next tick will report the wrap
      // the engine wrapped, but the listener still hears the end of the loop (latency)
      else if (p < start && this.ctx.currentTime - this.wrapTime < this.latency() + 0.25) p += len;
    }
    return Math.max(0, Math.min(this.duration, p));
  }

  private disconnectGraph(): void {
    this.node?.disconnect();
    this.stretch?.disconnect();
    this.analyser?.disconnect();
    this.node = null;
    this.stretch = null;
    this.analyser = null;
  }

  private async dropContext(): Promise<void> {
    this.disconnectGraph();
    const old = this.ctx;
    this.ctx = null;
    this.staleContext = false;
    if (old) await old.close().catch(() => undefined);
  }

  /**
   * Rebuilds the graph and reloads the stems, keeping position and mixer state.
   * `hard` also replaces the AudioContext (device lost or a repair that did not help).
   */
  async recover(reason: string, hard = false): Promise<void> {
    if (this.recovering) return;
    this.recovering = true;
    const resumeAt = this.position();
    const wasPlaying = this.wantPlaying;
    this.log(`ripristino${hard ? " completo" : ""}: ${reason}`);
    this.on.status?.("ripristino", reason);
    try {
      if (hard) await this.dropContext();
      else this.disconnectGraph();
      if (this.loaded) {
        const { songId, tracks } = this.loaded;
        await this.load(songId, tracks);
        this.seek(resumeAt);
        if (wasPlaying) await this.play();
      } else {
        await this.ensureGraph();
      }
      this.on.status?.("pronto", "Audio ripristinato");
    } catch (e) {
      this.log(`ripristino fallito: ${(e as Error).message}`);
      this.on.status?.("errore", (e as Error).message);
    } finally {
      this.recovering = false;
    }
  }

  /** Test hook: makes the worklet throw, to exercise recover(). */
  simulateCrash(): void {
    this.node?.port.postMessage({ type: "crash" });
  }

  /** Test hook: silences the stretch output while the engine plays (exercises the watchdog). */
  simulateSilentOutput(): void {
    void this.stretch?.schedule({ active: false });
  }
}
