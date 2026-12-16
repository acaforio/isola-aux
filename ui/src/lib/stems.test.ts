import { describe, expect, it } from "vitest";
import { formatTime, rulerStep } from "./format";
import { faderToGain, formatDb, trackGains, type TrackState } from "./stems";

const t = (over: Partial<TrackState>): TrackState => ({
  id: "vocals",
  fader: 0.8,
  pan: 0,
  muted: false,
  solo: false,
  empty: false,
  ...over,
});

describe("mixer maths", () => {
  it("fader 0.8 is unity, 0 is silence, top is about +6 dB", () => {
    expect(faderToGain(0.8)).toBeCloseTo(1);
    expect(faderToGain(0)).toBe(0);
    expect(formatDb(faderToGain(1))).toBe("+5.8");
    expect(formatDb(0)).toBe("-∞");
  });

  it("mute, solo and empty tracks", () => {
    const g = trackGains([
      t({ solo: true }),
      t({ id: "drums" }),
      t({ id: "bass", solo: true, muted: true }),
      t({ id: "other", solo: true, empty: true }),
    ]);
    expect(g[0]).toEqual({ left: 1, right: 1 });
    expect(g[1]).toEqual({ left: 0, right: 0 }); // not soloed
    expect(g[2]).toEqual({ left: 0, right: 0 }); // mute wins over solo
    expect(g[3]).toEqual({ left: 0, right: 0 }); // empty stays silent
  });

  it("solo on an empty track does not silence the others", () => {
    const g = trackGains([t({}), t({ id: "other", solo: true, empty: true })]);
    expect(g[0]).toEqual({ left: 1, right: 1 });
  });

  it("balance pan keeps the centre at unity", () => {
    const [left] = trackGains([t({ pan: -0.5 })]);
    expect(left).toEqual({ left: 1, right: 0.5 });
    const [right] = trackGains([t({ pan: 1 })]);
    expect(right).toEqual({ left: 0, right: 1 });
  });
});

describe("format", () => {
  it("formats times", () => {
    expect(formatTime(83.46)).toBe("1:23");
    expect(formatTime(83.46, true)).toBe("1:23.4");
    expect(formatTime(5, true)).toBe("0:05.0");
    expect(formatTime(Number.NaN)).toBe("0:00");
  });
  it("chooses readable ruler steps", () => {
    expect(rulerStep(100)).toBe(1);
    expect(rulerStep(10)).toBe(10);
  });
});
