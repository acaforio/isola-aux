// Pure DSP of the Isola engine, shared by the AudioWorklet and the unit tests.
// Reads every stem at the same fractional position (varispeed, cubic Hermite),
// applies smoothed per-stem L/R gains and a master gain, and sums them.
// Pitch is corrected downstream by ONE Signalsmith Stretch node (see DECISIONI).
// The metronome is a track of the engine (index CLICK_TRACK): its clicks are scheduled
// in song time, so they follow tempo, seek and loop like the stems.
// Real-time rules: process() never allocates, logs or awaits.

export const MAX_STEMS = 8;
/** Gain/level slot of the metronome track (stems use the slots before it). */
export const CLICK_TRACK = MAX_STEMS - 1;
/** Click kinds (same numbers as lib/metronome.ts). */
export const CLICK_BEAT = 0;
export const CLICK_ACCENT = 1;
export const CLICK_SUB = 2;
/** Subdivision clicks are softer than the beats. */
const SUB_GAIN = 0.55;
const INT16_SCALE = 1 / 32768;
/** Shortest loop A-B (shorter regions are ignored). */
export const MIN_LOOP_SEC = 0.05;
/** Crossfade at the loop point (no click, no gap). */
const LOOP_XFADE_SEC = 0.01;

export interface StemData {
  /** Planar int16: frames of left, then frames of right. */
  data: Int16Array;
  frames: number;
}

/** process() results */
export const EVENT_NONE = 0;
export const EVENT_ENDED = 1;

export class EngineCore {
  readonly sampleRate: number;
  private stems: StemData[] = [];
  private frames = 0;
  private pos = 0; // fractional frame index
  private rate = 1;
  private playing = false;

  // per-stem gains: target (set from UI) and current (smoothed per sample)
  private readonly targetL = new Float32Array(MAX_STEMS);
  private readonly targetR = new Float32Array(MAX_STEMS);
  private readonly curL = new Float32Array(MAX_STEMS);
  private readonly curR = new Float32Array(MAX_STEMS);
  private targetMaster = 1;
  private master = 1;
  private readonly smooth: number; // one-pole coefficient (~8 ms)

  // de-click envelope for play/pause/seek (~6 ms ramps)
  private fade = 0;
  private fadeTarget = 0;
  private readonly fadeStep: number;
  private pendingSeek = -1;

  private loopStart = 0;
  private loopEnd = 0;

  // metronome: click times (frames of the song) and kinds, sorted
  private clickFrames = new Float64Array(0);
  private clickKinds = new Uint8Array(0);
  private clickIdx = 0;
  private clickPrev = -1e18; // last position seen: a jump re-searches clickIdx
  private soundNormal: Float32Array = new Float32Array(0);
  private soundAccent: Float32Array = new Float32Array(0);
  /** Playback step of the click sample: compensates varispeed + pitch of the stretch. */
  private clickStep = 1;
  private voice: Float32Array | null = null;
  private voicePos = 0;
  private voiceGain = 0;
  private voiceCount = false; // count-in click: own gain, ignores mute/solo

  // count-in: the song holds while one bar of clicks plays (song-time frames, at rate)
  private countLen = 0;
  private countElapsed = 0;
  private countNext = 0;
  private countInterval = 0;
  private countLeft = 0;
  private countTotal = 0;
  private countGain = 0;

  /** Per-stem peak since the last readLevels() (post-gain, mono max). */
  readonly levels = new Float32Array(MAX_STEMS);

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.smooth = 1 - Math.exp(-1 / (0.008 * sampleRate));
    this.fadeStep = 1 / (0.006 * sampleRate);
    this.targetL.fill(1);
    this.targetR.fill(1);
    this.curL.fill(1);
    this.curR.fill(1);
  }

  load(stems: StemData[]): void {
    this.stems = stems.slice(0, CLICK_TRACK);
    this.frames = this.stems.reduce((m, s) => Math.max(m, s.frames), 0);
    this.pos = 0;
    this.playing = false;
    this.fade = 0;
    this.fadeTarget = 0;
    this.pendingSeek = -1;
    this.clickPrev = -1e18;
    this.voice = null;
    this.countLen = 0;
    this.countLeft = 0;
    for (let i = 0; i < MAX_STEMS; i++) this.curL[i] = this.targetL[i]!;
    for (let i = 0; i < MAX_STEMS; i++) this.curR[i] = this.targetR[i]!;
  }

  get duration(): number {
    return this.frames / this.sampleRate;
  }
  get position(): number {
    return (this.pendingSeek >= 0 ? this.pendingSeek : this.pos) / this.sampleRate;
  }
  get isPlaying(): boolean {
    return this.playing;
  }
  /** true while the count-in plays (the song has not started yet). */
  get isCounting(): boolean {
    return this.countLen > 0;
  }
  get stemCount(): number {
    return this.stems.length;
  }

  // Setters reject non-finite values: one NaN would stick in the smoothed gains
  // and, downstream, in the stretch state (permanent silence).
  setGain(index: number, left: number, right: number): void {
    if (!(index >= 0 && index < MAX_STEMS)) return;
    if (!Number.isFinite(left) || !Number.isFinite(right)) return;
    this.targetL[index] = Math.max(0, left);
    this.targetR[index] = Math.max(0, right);
  }
  setMaster(value: number): void {
    if (Number.isFinite(value)) this.targetMaster = Math.max(0, value);
  }
  setRate(value: number): void {
    if (Number.isFinite(value)) this.rate = Math.min(4, Math.max(0.25, value));
  }
  play(): void {
    if (this.frames === 0) return;
    if (this.pos >= this.frames - 3) this.pos = 0;
    this.playing = true;
    this.fadeTarget = 1;
  }
  pause(): void {
    this.fadeTarget = 0; // playing becomes false once the fade reaches 0
  }
  seek(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    this.countLen = 0;
    this.countLeft = 0;
    const target = Math.min(Math.max(0, seconds * this.sampleRate), Math.max(0, this.frames - 4));
    if (this.playing && this.fade > 0) {
      this.pendingSeek = target; // fade out, jump, fade in
    } else {
      this.pos = target;
      this.pendingSeek = -1;
    }
  }
  /** Loop A-B in seconds; A >= B (e.g. 0, 0) turns it off. Wraps only when crossing B. */
  setLoop(startSec: number, endSec: number): void {
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec)) return;
    this.loopStart = Math.max(0, startSec * this.sampleRate);
    this.loopEnd = Math.max(0, endSec * this.sampleRate);
  }

  /** Click times in seconds of the song (sorted) and their kinds (CLICK_*). */
  setClicks(times: Float64Array, kinds: Uint8Array): void {
    const n = Math.min(times.length, kinds.length);
    const frames = new Float64Array(n);
    for (let i = 0; i < n; i++) frames[i] = times[i]! * this.sampleRate;
    this.clickFrames = frames;
    this.clickKinds = kinds.slice(0, n);
    this.clickPrev = -1e18;
  }
  setClickSounds(normal: Float32Array, accent: Float32Array): void {
    this.soundNormal = normal;
    this.soundAccent = accent;
    this.voice = null;
  }
  /** Ratio at which click samples are read (1 = as rendered). */
  setClickStep(value: number): void {
    if (Number.isFinite(value)) this.clickStep = Math.min(4, Math.max(0.25, value));
  }
  /**
   * Plays `beats` clicks before the song continues from the current position.
   * `offsetSec`: from the position to the song's next beat, so the count keeps its pulse.
   * Call right before play().
   */
  startCountIn(beats: number, intervalSec: number, offsetSec: number, gain: number): void {
    this.countLen = 0;
    this.countLeft = 0;
    if (!(beats > 0 && intervalSec > 0.05 && intervalSec < 5) || !Number.isFinite(offsetSec))
      return;
    const interval = intervalSec * this.sampleRate;
    const offset = Math.min(Math.max(0, offsetSec * this.sampleRate), interval * 0.999);
    this.countInterval = interval;
    this.countLen = beats * interval - offset;
    this.countElapsed = 0;
    this.countNext = 0;
    this.countLeft = this.countTotal = Math.round(beats);
    this.countGain = Number.isFinite(gain) ? Math.max(0, gain) : 0;
  }

  private startVoice(sample: Float32Array, gain: number, count: boolean): void {
    if (sample.length < 2) return;
    this.voice = sample;
    this.voicePos = 0;
    this.voiceGain = gain;
    this.voiceCount = count;
  }

  /** Next sample of the click voice (0 when silent). */
  private voiceSample(): number {
    const s = this.voice;
    if (s === null) return 0;
    const p = this.voicePos;
    const i = p | 0;
    if (i + 1 >= s.length) {
      this.voice = null;
      return 0;
    }
    this.voicePos = p + this.clickStep;
    const a = s[i]!;
    return (a + (s[i + 1]! - a) * (p - i)) * this.voiceGain;
  }

  /** Starts the clicks that fall in [p, p + rate). */
  private scheduleClicks(p: number): void {
    const cf = this.clickFrames;
    const nc = cf.length;
    if (nc === 0) return;
    let ci = this.clickIdx;
    if (p < this.clickPrev || p > this.clickPrev + 4 * this.rate + 1) {
      // seek or loop wrap: a click right before p (e.g. on A) still plays
      const from = p - this.rate;
      let lo = 0;
      let hi = nc;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cf[mid]! < from) lo = mid + 1;
        else hi = mid;
      }
      ci = lo;
    }
    this.clickPrev = p;
    const end = p + this.rate;
    while (ci < nc && cf[ci]! < end) {
      const kind = this.clickKinds[ci]!;
      this.startVoice(
        kind === CLICK_ACCENT ? this.soundAccent : this.soundNormal,
        kind === CLICK_SUB ? SUB_GAIN : 1,
        false,
      );
      ci++;
    }
    this.clickIdx = ci;
  }

  readLevels(out: Float32Array): void {
    for (let i = 0; i < MAX_STEMS; i++) {
      out[i] = this.levels[i]!;
      this.levels[i] = 0;
    }
  }

  /** Renders n frames into L/R. Returns EVENT_ENDED when the song finished. */
  process(L: Float32Array, R: Float32Array, n: number): number {
    if (!this.playing) {
      L.fill(0, 0, n);
      R.fill(0, 0, n);
      return EVENT_NONE;
    }
    const stems = this.stems;
    const ns = stems.length;
    const k = this.smooth;
    const last = this.frames - 3;
    const loopLen = this.loopEnd - this.loopStart;
    const loopOn = loopLen >= MIN_LOOP_SEC * this.sampleRate;
    // crossfade window before B: the end of the loop fades into the audio just before A
    const xf = Math.min(LOOP_XFADE_SEC * this.sampleRate, loopLen / 4);
    const xfStart = this.loopEnd - xf;
    for (let f = 0; f < n; f++) {
      // envelope: towards 0 when pausing or before a pending seek
      const want = this.pendingSeek >= 0 ? 0 : this.fadeTarget;
      if (this.fade < want) this.fade = Math.min(want, this.fade + this.fadeStep);
      else if (this.fade > want) this.fade = Math.max(want, this.fade - this.fadeStep);
      if (this.fade === 0) {
        if (this.pendingSeek >= 0) {
          this.pos = this.pendingSeek;
          this.pendingSeek = -1;
        } else if (this.fadeTarget === 0) {
          this.playing = false;
          L.fill(0, f, n);
          R.fill(0, f, n);
          return EVENT_NONE;
        }
      }

      if (this.countLen > 0) {
        // count-in: the song holds, only the count clicks sound
        if (this.countLeft > 0 && this.countElapsed >= this.countNext) {
          const first = this.countLeft === this.countTotal;
          this.startVoice(first ? this.soundAccent : this.soundNormal, 1, true);
          this.countLeft--;
          this.countNext += this.countInterval;
        }
        this.countElapsed += this.rate;
        if (this.countElapsed >= this.countLen) this.countLen = 0;
        this.master += (this.targetMaster - this.master) * k;
        // the count starts at full level (the play fade-in would swallow the first click)
        const env = this.fadeTarget > 0 ? 1 : this.fade;
        const v = this.voiceSample() * this.countGain * env * this.master;
        L[f] = v;
        R[f] = v;
        const a = v > 0 ? v : -v;
        if (a > this.levels[CLICK_TRACK]!) this.levels[CLICK_TRACK] = a;
        continue;
      }

      const p = this.pos;
      // 0 outside the crossfade, rising to 1 at B
      const w = loopOn && p >= xfStart && p < this.loopEnd ? (p - xfStart) / xf : 0;
      if (p >= last) {
        this.playing = false;
        this.fade = 0;
        this.fadeTarget = 0;
        this.pos = this.frames;
        L.fill(0, f, n);
        R.fill(0, f, n);
        return EVENT_ENDED;
      }
      const i = p | 0;
      const x = p - i;
      const i0 = i > 0 ? i - 1 : 0;
      this.master += (this.targetMaster - this.master) * k;
      const env = this.fade * this.master * INT16_SCALE;
      let sl = 0;
      let sr = 0;
      for (let s = 0; s < ns; s++) {
        const gl = (this.curL[s] = this.curL[s]! + (this.targetL[s]! - this.curL[s]!) * k);
        const gr = (this.curR[s] = this.curR[s]! + (this.targetR[s]! - this.curR[s]!) * k);
        if (gl < 1e-5 && gr < 1e-5) continue;
        const st = stems[s]!;
        if (i + 2 >= st.frames) continue;
        const d = st.data;
        const o = st.frames;
        let vl: number;
        let vr: number;
        if (x === 0) {
          vl = d[i]!;
          vr = d[o + i]!;
        } else {
          vl = hermite(x, d[i0]!, d[i]!, d[i + 1]!, d[i + 2]!);
          vr = hermite(x, d[o + i0]!, d[o + i]!, d[o + i + 1]!, d[o + i + 2]!);
        }
        if (w > 0) {
          const q = p - loopLen; // same offset before A
          vl = vl * (1 - w) + readAt(d, 0, o, q) * w;
          vr = vr * (1 - w) + readAt(d, o, o, q) * w;
        }
        vl *= gl * env;
        vr *= gr * env;
        sl += vl;
        sr += vr;
        const a = vl > 0 ? vl : -vl;
        const b = vr > 0 ? vr : -vr;
        const m = a > b ? a : b;
        if (m > this.levels[s]!) this.levels[s] = m;
      }
      // metronome track
      this.scheduleClicks(p);
      const cl = (this.curL[CLICK_TRACK] =
        this.curL[CLICK_TRACK]! + (this.targetL[CLICK_TRACK]! - this.curL[CLICK_TRACK]!) * k);
      const cr = (this.curR[CLICK_TRACK] =
        this.curR[CLICK_TRACK]! + (this.targetR[CLICK_TRACK]! - this.curR[CLICK_TRACK]!) * k);
      const cv = this.voiceSample();
      if (cv !== 0) {
        const e = this.fade * this.master;
        const vl = cv * (this.voiceCount ? this.countGain : cl) * e;
        const vr = cv * (this.voiceCount ? this.countGain : cr) * e;
        sl += vl;
        sr += vr;
        const a = vl > 0 ? vl : -vl;
        const b = vr > 0 ? vr : -vr;
        const m = a > b ? a : b;
        if (m > this.levels[CLICK_TRACK]!) this.levels[CLICK_TRACK] = m;
      }
      L[f] = sl;
      R[f] = sr;
      // loop: wrap only when B is crossed now (a seek past B plays on)
      const next = p + this.rate;
      this.pos = loopOn && next >= this.loopEnd && p < this.loopEnd ? next - loopLen : next;
    }
    return EVENT_NONE;
  }
}

/** One channel at fractional frame p (0 outside the data). */
function readAt(d: Int16Array, offset: number, frames: number, p: number): number {
  if (p < 0) return 0;
  const i = p | 0;
  if (i + 2 >= frames) return 0;
  const x = p - i;
  const i0 = i > 0 ? i - 1 : 0;
  if (x === 0) return d[offset + i]!;
  return hermite(x, d[offset + i0]!, d[offset + i]!, d[offset + i + 1]!, d[offset + i + 2]!);
}

function hermite(x: number, y0: number, y1: number, y2: number, y3: number): number {
  const c1 = 0.5 * (y2 - y0);
  const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
  const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
  return ((c3 * x + c2) * x + c1) * x + y1;
}
