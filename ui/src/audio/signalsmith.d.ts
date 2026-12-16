declare module "signalsmith-stretch" {
  export interface StretchNode extends AudioWorkletNode {
    start(when?: number): Promise<void>;
    stop(when?: number): Promise<void>;
    schedule(change: {
      output?: number;
      active?: boolean;
      input?: number;
      rate?: number;
      semitones?: number;
      tonalityHz?: number;
    }): Promise<void>;
    latency(): Promise<number>;
  }
  export default function SignalsmithStretch(
    ctx: BaseAudioContext,
    options?: AudioWorkletNodeOptions,
  ): Promise<StretchNode>;
}
