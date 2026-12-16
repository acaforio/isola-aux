import { describe, expect, it } from "vitest";
import {
  clampOffset,
  formatOffset,
  inPause,
  lineIndexAt,
  looksLikeLrc,
  wordsSung,
  type LyricLine,
} from "./lyrics";

const lines: LyricLine[] = [
  {
    start: 10,
    end: 13,
    text: "We chase misprinted lies",
    words: [
      { start: 10, end: 10.4, text: "We" },
      { start: 10.4, end: 11, text: "chase" },
      { start: 11, end: 12, text: "misprinted" },
      { start: 12, end: 13, text: "lies" },
    ],
  },
  { start: 14, end: 16, text: "We face the path of time" },
  { start: 30, end: 33, text: "And yet I fight" },
];

describe("testi sincronizzati", () => {
  it("finds the line being sung, with the offset", () => {
    expect(lineIndexAt(lines, 5)).toBe(-1);
    expect(lineIndexAt(lines, 10)).toBe(0);
    expect(lineIndexAt(lines, 13.5)).toBe(0);
    expect(lineIndexAt(lines, 14.1)).toBe(1);
    expect(lineIndexAt(lines, 99)).toBe(2);
    // text 1 s later: at 10.5 the first line has not started yet
    expect(lineIndexAt(lines, 10.5, 1)).toBe(-1);
    expect(lineIndexAt(lines, 13.5, -0.5)).toBe(1);
  });

  it("counts the words already sung", () => {
    expect(wordsSung(lines[0]!, 9)).toBe(0);
    expect(wordsSung(lines[0]!, 10.5)).toBe(2);
    expect(wordsSung(lines[0]!, 20)).toBe(4);
    expect(wordsSung(lines[0]!, 10.5, 0.2)).toBe(1);
    expect(wordsSung(lines[1]!, 15)).toBe(0); // no word times
  });

  it("knows the pauses between lines", () => {
    expect(inPause(lines, -1, 3)).toBe(true);
    expect(inPause(lines, 0, 13.5)).toBe(false); // the next line is close
    expect(inPause(lines, 1, 16.5)).toBe(false); // just ended
    expect(inPause(lines, 1, 20)).toBe(true); // long gap before the next line
  });

  it("formats and clamps the offset, recognises LRC text", () => {
    expect(formatOffset(0)).toBe("0 s");
    expect(formatOffset(0.25)).toBe("+0,25 s");
    expect(formatOffset(-1.5)).toBe("−1,50 s");
    expect(clampOffset(40)).toBe(30);
    expect(clampOffset(-0.333)).toBe(-0.33);
    expect(looksLikeLrc("[00:01.00]a\n[00:02.00]b\n[00:03.10]c")).toBe(true);
    expect(looksLikeLrc("[Chorus]\nla la la")).toBe(false);
  });
});
