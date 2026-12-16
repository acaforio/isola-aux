// The uninstaller's removal of the app's data (app/installer.nsh): the macro is compiled
// with the project's makensis into a tiny program, run silently with LOCALAPPDATA inside
// temp/ (the real installation is never touched), then the folders are checked.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { OWNED_MARKER, ownDir, UNINSTALL_INFO, writeUninstallInfo } from "./folders";
import type { Folders } from "./paths";

const root = path.resolve(".");
const base = path.resolve("temp", "vitest-installer");
const tools = path.join(base, "programmi");

/** makensis downloaded by electron-builder into the project cache (null if not yet). */
function makensis(): string | null {
  const cache = process.env.ELECTRON_BUILDER_CACHE || path.join(root, ".cache", "electron-builder");
  if (process.platform !== "win32" || !fs.existsSync(cache)) return null;
  for (const d of fs.readdirSync(cache).filter((n) => /^nsis-\d/.test(n))) {
    for (const sub of fs.readdirSync(path.join(cache, d))) {
      const exe = path.join(cache, d, sub, "makensis.exe");
      if (fs.existsSync(exe)) return exe;
    }
  }
  return null;
}
const tool = makensis();

/** Compiles customUnInstall into a silent program answering `answer` to the question. */
function compile(answer: "IDYES" | "IDNO"): string {
  const exe = path.join(tools, `disinstalla-${answer}.exe`);
  const script = path.join(tools, `disinstalla-${answer}.nsi`);
  const lines = [
    "Unicode true",
    "!include LogicLib.nsh",
    // never an update here (electron-builder defines the real one)
    "!macro _isUpdated _a _b _t _f",
    '  StrCmp "0" "1" `${_t}` `${_f}`',
    "!macroend",
    '!define isUpdated `"" isUpdated ""`',
    `!include "${path.join(root, "app", "installer.nsh")}"`,
    `OutFile "${exe}"`,
    "RequestExecutionLevel user",
    "SilentInstall silent",
    "Section",
    "  !insertmacro customUnInstall",
    "SectionEnd",
  ];
  fs.writeFileSync(script, lines.join("\r\n"));
  execFileSync(tool!, ["/V2", `/DISOLA_SILENT_ANSWER=${answer}`, script]);
  return exe;
}

const exists = (...p: string[]) => fs.existsSync(path.join(...p));
const write = (file: string, text = "x") => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

/** An installation with chosen folders: work on another "disk" that already had the
 * user's own temp folder, logs with a file of the user, a library with one song. */
function install(where: string, withSong: boolean) {
  const local = path.join(where, "AppData", "Local");
  const home = path.join(local, "Isola Aux");
  const folders: Folders = {
    library: path.join(where, "Brani di Niccolò", "Isola Aux"),
    exports: path.join(where, "Documenti", "Isola Aux", "Export"),
    work: path.join(where, "Disco D"),
    logs: path.join(where, "Diagnosi è"),
  };
  write(path.join(home, "profilo", "Preferences"));
  write(path.join(home, "settings.json"), "{}");
  writeUninstallInfo(home, folders);
  // the user's own folder named temp, there before the app: never deleted
  write(path.join(folders.work, "temp", "mio.txt"));
  ownDir(path.join(folders.work, "modelli"));
  write(path.join(folders.work, "modelli", "torch", "hub", "checkpoints", "a.th"));
  ownDir(path.join(folders.logs, "crash"));
  for (const f of ["app.log", "backend.log", "backend.log.1", "backend-console.log"])
    write(path.join(folders.logs, f));
  write(path.join(folders.logs, "altro.log")); // not the app's
  fs.mkdirSync(path.join(folders.library, "brani"), { recursive: true });
  write(path.join(folders.library, "libreria.json"), "{}");
  if (withSong) write(path.join(folders.library, "brani", "abc", "meta.json"), "{}");
  fs.mkdirSync(folders.exports, { recursive: true });
  return { local, home, folders };
}

const run = (exe: string, local: string) =>
  execFileSync(exe, [], { env: { ...process.env, LOCALAPPDATA: local } });

describe("cartelle dell'app", () => {
  beforeEach(() => fs.rmSync(path.join(base, "own"), { recursive: true, force: true }));

  it("contrassegna solo le cartelle che crea (o i modelli di una versione precedente)", () => {
    const own = path.join(base, "own");
    ownDir(path.join(own, "nuova"));
    expect(exists(own, "nuova", OWNED_MARKER)).toBe(true);
    write(path.join(own, "dell-utente", "file.txt"));
    ownDir(path.join(own, "dell-utente"));
    expect(exists(own, "dell-utente", OWNED_MARKER)).toBe(false);
    write(path.join(own, "modelli", "torch", "x"));
    ownDir(path.join(own, "modelli"), ["torch", "whisper"]);
    expect(exists(own, "modelli", OWNED_MARKER)).toBe(true);
  });

  it("scrive cartelle.ini in UTF-16, leggibile da Windows anche con gli accenti", () => {
    const home = path.join(base, "own", "home");
    writeUninstallInfo(home, { library: "D:\\Brani è", exports: "E", work: "W", logs: "L" });
    const raw = fs.readFileSync(path.join(home, UNINSTALL_INFO));
    expect([raw[0], raw[1]]).toEqual([0xff, 0xfe]); // BOM
    const text = raw.toString("utf16le");
    expect(text).toContain("[cartelle]\r\nlibrary=D:\\Brani è\r\nexports=E");
  });
});

// a freshly compiled program can wait seconds for the antivirus scan at its first run
describe.skipIf(!tool)("disinstallazione (app/installer.nsh)", { timeout: 60_000 }, () => {
  let yes = "";
  let no = "";
  beforeAll(() => {
    fs.rmSync(base, { recursive: true, force: true });
    fs.mkdirSync(tools, { recursive: true });
    yes = compile("IDYES");
    no = compile("IDNO");
  }, 60_000);

  it("con Sì toglie solo ciò che ha creato l'app; brani e cartelle dell'utente restano", () => {
    const { local, home, folders } = install(path.join(base, "si"), true);
    run(yes, local);
    expect(exists(home)).toBe(false);
    // work folder: the app's models gone, the user's temp and the folder itself stay
    expect(exists(folders.work, "modelli")).toBe(false);
    expect(exists(folders.work, "temp", "mio.txt")).toBe(true);
    // logs: the app's files gone, the user's file stays (so does the folder)
    for (const f of ["app.log", "backend.log", "backend.log.1", "backend-console.log", "crash"])
      expect(exists(folders.logs, f)).toBe(false);
    expect(exists(folders.logs, "altro.log")).toBe(true);
    // the library with a song is never touched; the empty export folder goes
    expect(exists(folders.library, "brani", "abc", "meta.json")).toBe(true);
    expect(exists(folders.library, "libreria.json")).toBe(true);
    expect(exists(folders.exports)).toBe(false);
  });

  it("con Sì e nessun brano toglie anche le cartelle rimaste vuote", () => {
    const { local, folders } = install(path.join(base, "vuota"), false);
    fs.rmSync(path.join(folders.work, "temp"), { recursive: true });
    ownDir(path.join(folders.work, "temp"));
    fs.rmSync(path.join(folders.logs, "altro.log"));
    run(yes, local);
    expect(exists(folders.library)).toBe(false);
    expect(exists(folders.work)).toBe(false);
    expect(exists(folders.logs)).toBe(false);
    expect(exists(path.dirname(folders.exports))).toBe(true); // Documenti\Isola Aux: not ours
  });

  it("con No non tocca niente", () => {
    const { local, home, folders } = install(path.join(base, "no"), true);
    run(no, local);
    expect(exists(home, "settings.json")).toBe(true);
    expect(exists(home, "profilo")).toBe(true);
    expect(exists(folders.work, "modelli", "torch")).toBe(true);
    expect(exists(folders.logs, "app.log")).toBe(true);
    expect(exists(folders.exports)).toBe(true);
  });
});
