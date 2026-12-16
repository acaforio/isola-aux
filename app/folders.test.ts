import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkFolder,
  countSongs,
  hasLibrary,
  LIBRARY_ITEMS,
  formatSize,
  moveItems,
  MOVE_MARGIN,
  readSettings,
  writeSettings,
} from "./folders";
import { defaultFolders, parseSettings, resolvePaths } from "./paths";

// inside the project (temp/), never %TEMP%
const base = path.resolve("temp", "vitest-folders");

function makeLibrary(dir: string, songs: string[]): void {
  for (const s of songs) {
    fs.mkdirSync(path.join(dir, "brani", s, "stems"), { recursive: true });
    fs.writeFileSync(path.join(dir, "brani", s, "meta.json"), `{"id":"${s}"}`);
    fs.writeFileSync(path.join(dir, "brani", s, "stems", "vocals.flac"), Buffer.alloc(5000, 7));
  }
  fs.writeFileSync(path.join(dir, "libreria.json"), '{"schema_version":1,"playlists":[]}');
}

beforeEach(() => fs.rmSync(base, { recursive: true, force: true }));
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

describe("settings.json", () => {
  it("round trip, with the backend keys derived from the folders", () => {
    const home = path.join(base, "home");
    const folders = defaultFolders(home, path.join(base, "Documenti"));
    expect(readSettings(home)).toBeNull();
    writeSettings(home, folders);
    const s = readSettings(home)!;
    expect(s.folders).toEqual(folders);
    expect(s.paths.data).toBe(folders.library);
    expect(s.paths.cache).toBe(path.join(folders.work, "modelli"));
    expect(s.paths.temp).toBe(path.join(folders.work, "temp"));
  });

  it("damaged, unknown version or relative folders mean first start", () => {
    expect(parseSettings(null)).toBeNull();
    expect(parseSettings("{rotto")).toBeNull();
    const ok = { library: "C:\\a", exports: "C:\\b", work: "C:\\c", logs: "C:\\d" };
    expect(parseSettings(JSON.stringify({ schema_version: 1, folders: ok }))).not.toBeNull();
    expect(parseSettings(JSON.stringify({ schema_version: 2, folders: ok }))).toBeNull();
    expect(
      parseSettings(JSON.stringify({ schema_version: 1, folders: { ...ok, work: "rel" } })),
    ).toBeNull();
  });
});

describe("installed paths", () => {
  it("first start: wizard needed, nothing written in the proposed folders", () => {
    const home = path.resolve("/u/AppData/Local/Isola Aux");
    const docs = path.resolve("/u/Documenti");
    const p = resolvePaths({}, "/x/dist/app", undefined, { home, documents: docs, settings: null });
    expect(p.mode).toBe("installed");
    expect(p.needsSetup).toBe(true);
    expect(p.folders!.library).toBe(path.join(docs, "Isola Aux"));
    expect(p.folders!.exports).toBe(path.join(docs, "Isola Aux", "Export"));
    expect(p.logs).toBe(path.join(home, "log"));
    expect(p.userData).toBe(path.join(home, "profilo"));
  });

  it("chosen folders are used; env variables of development do not override them", () => {
    const home = path.resolve("/u/home");
    const settings = parseSettings(
      JSON.stringify({
        schema_version: 1,
        folders: {
          library: path.resolve("/e/Brani"),
          exports: path.resolve("/d/Export"),
          work: path.resolve("/d/Lavoro"),
          logs: path.resolve("/d/Log"),
        },
      }),
    );
    const p = resolvePaths({ ISOLA_DATA_DIR: "/dev/data" }, "/x/dist/app", undefined, {
      home,
      documents: "/u/doc",
      settings,
    });
    expect(p.needsSetup).toBe(false);
    expect(p.data).toBe(path.resolve("/e/Brani"));
    expect(p.exports).toBe(path.resolve("/d/Export"));
    expect(p.cache).toBe(path.resolve("/d/Lavoro/modelli"));
    expect(p.temp).toBe(path.resolve("/d/Lavoro/temp"));
    expect(p.logs).toBe(path.resolve("/d/Log"));
  });
});

describe("folder checks", () => {
  it("creates the folder, reports free space and songs already there", () => {
    const dir = path.join(base, "nuova", "libreria");
    const c = checkFolder(dir);
    expect(c.ok).toBe(true);
    expect(fs.existsSync(dir)).toBe(true);
    expect(c.freeBytes).toBeGreaterThan(0);
    expect(c.songs).toBe(0);
    makeLibrary(dir, ["a", "b"]);
    expect(checkFolder(dir).songs).toBe(2);
    expect(hasLibrary(dir)).toBe(true);
  });

  it("refuses relative paths, files and missing disks", () => {
    expect(checkFolder("relativa").ok).toBe(false);
    fs.mkdirSync(base, { recursive: true });
    fs.writeFileSync(path.join(base, "file"), "x");
    expect(checkFolder(path.join(base, "file")).error).toMatch(/file/);
    expect(checkFolder("Q:\\non\\esiste").ok).toBe(false);
  });
});

describe("moving the library", () => {
  for (const forceCopy of [false, true]) {
    it(
      forceCopy ? "another disk: copy with progress, then delete" : "same disk: rename",
      async () => {
        const from = path.join(base, "vecchia");
        const to = path.join(base, "nuova");
        makeLibrary(from, ["a", "b", "c"]);
        fs.mkdirSync(path.join(from, "Export"));
        const seen: number[] = [];
        await moveItems(from, to, LIBRARY_ITEMS, (p) => seen.push(p.done / p.total), {
          forceCopy,
        });
        expect(countSongs(to)).toBe(3);
        expect(fs.existsSync(path.join(to, "libreria.json"))).toBe(true);
        expect(fs.readFileSync(path.join(to, "brani", "b", "stems", "vocals.flac")).length).toBe(
          5000,
        );
        expect(fs.existsSync(path.join(from, "brani"))).toBe(false);
        expect(fs.existsSync(path.join(from, "libreria.json"))).toBe(false);
        expect(fs.existsSync(path.join(from, "Export"))).toBe(true); // not part of the library
        expect(seen.at(-1)).toBe(1);
      },
    );
  }

  it("never overwrites a library already in the new folder", async () => {
    const from = path.join(base, "vecchia");
    const to = path.join(base, "nuova");
    makeLibrary(from, ["a"]);
    makeLibrary(to, ["z"]);
    await expect(moveItems(from, to, LIBRARY_ITEMS)).rejects.toThrow(/già/);
    expect(countSongs(from)).toBe(1);
    expect(countSongs(to)).toBe(1);
  });

  it("refuses to move the library inside itself", async () => {
    const from = path.join(base, "vecchia");
    makeLibrary(from, ["a"]);
    await expect(moveItems(from, path.join(from, "brani", "x"), LIBRARY_ITEMS)).rejects.toThrow(
      /dentro/,
    );
    expect(countSongs(from)).toBe(1);
  });

  it("a failed copy leaves the originals and no partial copy", async () => {
    const from = path.join(base, "vecchia");
    const to = path.join(base, "nuova");
    makeLibrary(from, ["a", "b"]);
    let calls = 0;
    await expect(
      moveItems(
        from,
        to,
        LIBRARY_ITEMS,
        () => {
          if (++calls === 3) throw new Error("disco pieno");
        },
        { forceCopy: true },
      ),
    ).rejects.toThrow(/disco pieno/);
    expect(countSongs(from)).toBe(2);
    expect(fs.existsSync(path.join(to, "brani"))).toBe(false);
  });

  it("another disk without enough space: nothing is copied or deleted", async () => {
    const from = path.join(base, "vecchia");
    const to = path.join(base, "nuova");
    makeLibrary(from, ["a", "b"]);
    const seen: number[] = [];
    await expect(
      moveItems(from, to, LIBRARY_ITEMS, (p) => seen.push(p.done), {
        forceCopy: true,
        free: () => MOVE_MARGIN, // the margin only: no room for the songs
      }),
    ).rejects.toThrow(/Spazio insufficiente in .*servono \d+ MB, liberi 200 MB/);
    expect(seen).toEqual([]);
    expect(countSongs(from)).toBe(2);
    expect(fs.existsSync(path.join(to, "brani"))).toBe(false);
    // the same disk needs no space: a rename
    await moveItems(from, to, LIBRARY_ITEMS, () => undefined, { free: () => 0 });
    expect(countSongs(to)).toBe(2);
  });

  it("sizes as Windows shows them", () => {
    expect(formatSize(5 * 1048576)).toBe("5 MB");
    expect(formatSize(1536 * 1048576)).toBe("1,5 GB");
  });
});
