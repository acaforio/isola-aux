import { describe, expect, it } from "vitest";
import type { FolderCheck, Folders } from "./api";
import { changedKeys, formatBytes, libraryChoice, sameFolder, spaceWarning } from "./folders";

const f: Folders = {
  library: "C:\\Users\\a\\Documents\\Isola Aux",
  exports: "C:\\Users\\a\\Documents\\Isola Aux\\Export",
  work: "C:\\Users\\a\\AppData\\Local\\Isola Aux",
  logs: "C:\\Users\\a\\AppData\\Local\\Isola Aux\\log",
};
const check = (patch: Partial<FolderCheck>): FolderCheck => ({
  ok: true,
  error: null,
  freeBytes: 100 * 1024 ** 3,
  songs: 0,
  ...patch,
});

describe("folder choices", () => {
  it("formats sizes the Italian way", () => {
    expect(formatBytes(500)).toBe("500 byte");
    expect(formatBytes(1536)).toBe("1,5 KB");
    expect(formatBytes(7.3e9)).toBe("6,8 GB");
    expect(formatBytes(250 * 1024 ** 3)).toBe("250 GB");
  });

  it("warns about little free space only where it matters", () => {
    expect(spaceWarning("library", check({}))).toBeNull();
    expect(spaceWarning("library", check({ freeBytes: 2 * 1024 ** 3 }))).toMatch(/5 GB/);
    expect(spaceWarning("logs", check({ freeBytes: 1000 }))).toBeNull();
    expect(spaceWarning("work", check({ ok: false, freeBytes: 1 }))).toBeNull();
  });

  it("compares folders ignoring case and the final slash", () => {
    expect(sameFolder("D:\\Musica\\", "d:\\musica")).toBe(true);
    expect(changedKeys(f, { ...f, exports: "E:\\Export" })).toEqual(["exports"]);
  });

  it("asks to move the songs only when there are songs and the target is free", () => {
    const moved = { ...f, library: "E:\\Isola" };
    expect(libraryChoice(f, f, 10, check({}))).toBe("none");
    expect(libraryChoice(f, moved, 10, check({}))).toBe("move-or-use");
    expect(libraryChoice(f, moved, 0, check({}))).toBe("none");
    expect(libraryChoice(f, moved, 10, check({ songs: 3 }))).toBe("use-existing");
  });
});
