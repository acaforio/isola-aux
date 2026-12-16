import { describe, expect, it } from "vitest";
import { fretSpan, loadGuitarDb, voicings } from "./guitar";

describe("schemi per chitarra", () => {
  it("finds the shapes of common chords", async () => {
    const db = await loadGuitarDb();
    const c = voicings(db, { root: 0, quality: "maj" });
    expect(c.exact).toBe(true);
    // open C: x32010
    expect(c.shapes[0]!.frets).toEqual([-1, 3, 2, 0, 1, 0]);
    const am7 = voicings(db, { root: 9, quality: "min7" });
    expect(am7.exact).toBe(true);
    expect(am7.shapes.length).toBeGreaterThan(1);
    // sharp keys are stored as "Csharp", "Fsharp"
    expect(voicings(db, { root: 6, quality: "min" }).shapes.length).toBeGreaterThan(0);
    expect(voicings(db, { root: 1, quality: "7" }).shapes.length).toBeGreaterThan(0);
  });

  it("uses slash shapes, else the chord without its bass, else the simple family", async () => {
    const db = await loadGuitarDb();
    const ce = voicings(db, { root: 0, quality: "maj", bass: 4 });
    expect(ce.exact).toBe(true);
    expect(ce.shapes[0]!.frets[1]).toBeGreaterThanOrEqual(0);
    const fsBass = voicings(db, { root: 10, quality: "maj", bass: 2 });
    expect(fsBass.shapes.length).toBeGreaterThan(0);
    expect(fsBass.exact).toBe(false);
    expect(voicings(db, { root: null, quality: null }).shapes).toEqual([]);
  });

  it("builds power chords on the low strings", async () => {
    const db = await loadGuitarDb();
    const e5 = voicings(db, { root: 4, quality: "5" });
    expect(e5.shapes[0]!.frets).toEqual([0, 2, 2, -1, -1, -1]);
    const g5 = voicings(db, { root: 7, quality: "5" }).shapes;
    expect(g5.some((v) => v.baseFret === 3 && v.frets[0] === 1)).toBe(true);
    expect(fretSpan(g5[0]!)).toBeGreaterThanOrEqual(4);
  });
});
