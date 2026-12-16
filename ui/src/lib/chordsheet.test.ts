import { describe, expect, it } from "vitest";
import { chordName, type BarTile, type ChordSegment } from "./chords";
import { chordSheetHtml, sheetBars, usedChords } from "./chordsheet";

const seg = (start: number, root: number | null, quality = "maj"): ChordSegment =>
  ({ start, end: start + 2, root, quality, bass: null }) as ChordSegment;

const tiles: BarTile[] = [
  { bar: 0, start: 0, end: 1, chords: [seg(0, null)] },
  { bar: 1, start: 1, end: 3, chords: [seg(1, 0)] },
  { bar: 2, start: 3, end: 5, chords: [seg(3, 0)] },
  { bar: 3, start: 5, end: 7, chords: [seg(5, 9, "min"), seg(6, 7)] },
];

describe("chord sheet", () => {
  it("bars with names in the shifted key, repeats as %", () => {
    const bars = sheetBars(tiles, (c) => chordName(c, { tonic: 0, mode: "major" }, 2));
    expect(bars.map((b) => b.chords)).toEqual([["N.C."], ["D"], ["D"], ["Bm", "A"]]);
    expect(bars.map((b) => b.repeat)).toEqual([false, false, true, false]);
    expect(usedChords(bars)).toEqual(["D", "Bm", "A"]);
  });

  it("one page per song, escaped text, pickup and diagrams", () => {
    const bars = sheetBars(tiles, (c) => chordName(c, null));
    const html = chordSheetHtml("Prova <1>", [
      {
        title: "Rock & roll",
        artist: "Isola",
        info: ["Tonalità C", "120 bpm"],
        bars,
        noBeats: false,
        diagrams: [{ name: "C", svg: "<svg></svg>" }],
      },
      { title: "Vuoto", artist: "", info: [], bars: [], noBeats: true, diagrams: [] },
    ]);
    expect(html).toContain("<title>Prova &lt;1&gt;</title>");
    expect(html).toContain("Rock &amp; roll");
    expect(html.match(/class="page"/g)).toHaveLength(2);
    expect(html).toContain("levare");
    expect(html).toContain('<span class="rep">%</span>');
    expect(html).toContain("<figcaption>C</figcaption><svg></svg>");
    expect(html).toContain("Nessun accordo");
    // 4 bars -> one full row
    expect(html.match(/<tr>/g)).toHaveLength(1);
  });
});
