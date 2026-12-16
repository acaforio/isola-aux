import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mustAcceptTerms, TERMS_VERSION, termsPoints, termsText } from "./terms";

const read = (...parts: string[]) =>
  fs.readFileSync(path.join(process.cwd(), ...parts), "utf8").replace(/\r\n/g, "\n");

describe("terms of use", () => {
  it("CONDIZIONI-D-USO.txt is the public text", () => {
    expect(read("CONDIZIONI-D-USO.txt")).toBe(termsText(false));
  });


  it("names what goes on the internet and the license", () => {
    for (const link of [false, true]) {
      const points = termsPoints(link);
      expect(points).toHaveLength(5);
      expect(points[3]).toMatch(/modelli AI/);
      expect(points[3]).toMatch(/LRCLIB/);
      expect(points[4]).toMatch(/Apache 2\.0/);
    }
  });

  it("is asked only in the packaged app, until this version is accepted", () => {
    expect(mustAcceptTerms("dev", null)).toBe(false);
    expect(mustAcceptTerms(undefined, null)).toBe(false);
    expect(mustAcceptTerms("installed", null)).toBe(true);
    expect(mustAcceptTerms("portable", null)).toBe(true);
    expect(mustAcceptTerms("portable", "0")).toBe(true); // an older text
    expect(mustAcceptTerms("installed", TERMS_VERSION)).toBe(false);
  });
});
