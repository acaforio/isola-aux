import { describe, expect, it } from "vitest";
import {
  clampSemitones,
  clampTempo,
  clampTuning,
  formatSemitones,
  formatTempo,
  normalizeLoop,
  tempoMarking,
  totalSemitones,
  tuningCents,
} from "./tempo";

describe("tempo e tonalità", () => {
  it("keeps tempo in 50..150% on whole percents", () => {
    expect(clampTempo(0.3)).toBe(0.5);
    expect(clampTempo(2)).toBe(1.5);
    expect(clampTempo(0.904)).toBe(0.9);
    expect(clampTempo(Number.NaN)).toBe(1);
  });

  it("keeps semitones in ±12 and tuning in 415..466 Hz", () => {
    expect(clampSemitones(13)).toBe(12);
    expect(clampSemitones(-2.4)).toBe(-2);
    expect(clampTuning(400)).toBe(415);
    expect(clampTuning(432)).toBe(432);
  });

  it("retuning adds cents to the stretch shift", () => {
    expect(totalSemitones(2, 440)).toBeCloseTo(2, 9);
    expect(tuningCents(432)).toBeCloseTo(-31.77, 2);
    expect(totalSemitones(0, 880)).toBeCloseTo(12, 9);
    expect(totalSemitones(-1, 432)).toBeCloseTo(-1.3177, 4);
  });

  it("formats values in Italian", () => {
    expect(formatTempo(1)).toBe("100%");
    expect(formatTempo(0.75)).toBe("75%");
    expect(formatTempo(0.5, 120)).toBe("60 bpm");
    expect(formatSemitones(0)).toBe("Originale");
    expect(formatSemitones(1)).toBe("+1 semitono");
    expect(formatSemitones(-3)).toBe("−3 semitoni");
    expect(tempoMarking(61)).toBe("Larghetto");
    expect(tempoMarking(72)).toBe("Adagio");
  });

  it("normalizes the loop region", () => {
    expect(normalizeLoop(12, 4, 100)).toEqual({ start: 4, end: 12 });
    expect(normalizeLoop(-3, 5, 100)).toEqual({ start: 0, end: 5 });
    expect(normalizeLoop(95, 130, 100)).toEqual({ start: 95, end: 100 });
    expect(normalizeLoop(5, 5.1, 100)).toBeNull();
    expect(normalizeLoop(Number.NaN, 5, 100)).toBeNull();
  });
});
