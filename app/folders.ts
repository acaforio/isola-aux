// Folder operations of the installed version: checking a chosen folder, reading and writing
// settings.json, moving the song library (or the downloaded models) to a new folder.
import fs from "node:fs";
import path from "node:path";
import { parseSettings, SETTINGS_FILE, type Folders, type Settings, makeSettings } from "./paths";

/** What the song library is made of (backend: `brani\` and `libreria.json`). */
export const LIBRARY_ITEMS = ["brani", "libreria.json"];
/** Downloaded AI models inside the work folder. */
export const MODEL_ITEMS = ["modelli"];
/** The chosen folders for the uninstaller (app/installer.nsh), next to settings.json. */
export const UNINSTALL_INFO = "cartelle.ini";
/** Marks a folder created by the app: only those may be deleted by the uninstaller. */
export const OWNED_MARKER = ".isola-aux";

export interface FolderCheck {
  ok: boolean;
  /** Italian message for the user when not ok. */
  error: string | null;
  /** Free bytes on that disk (null when unknown). */
  freeBytes: number | null;
  /** Songs already in a library there (0: none). */
  songs: number;
}

/** Nearest folder that exists, going up from `dir`. */
function existingParent(dir: string): string | null {
  let d = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(d)) return d;
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
}

export function freeBytes(dir: string): number | null {
  const at = existingParent(dir);
  if (!at) return null;
  try {
    const s = fs.statfsSync(at);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

/** Songs in the library at `dir` (folders inside `brani`). */
export function countSongs(dir: string): number {
  try {
    return fs
      .readdirSync(path.join(dir, "brani"), { withFileTypes: true })
      .filter((e) => e.isDirectory()).length;
  } catch {
    return 0;
  }
}

export function hasLibrary(dir: string): boolean {
  return countSongs(dir) > 0 || fs.existsSync(path.join(dir, "libreria.json"));
}

/**
 * Can the app use `dir`? It must be an absolute path on an existing disk where we can
 * create folders and write. Creates the folder (that is the point of choosing it).
 */
export function checkFolder(dir: string, create = true): FolderCheck {
  const fail = (error: string): FolderCheck => ({
    ok: false,
    error,
    freeBytes: null,
    songs: 0,
  });
  if (typeof dir !== "string" || !dir.trim() || !path.isAbsolute(dir))
    return fail("Scegli una cartella completa (per esempio D:\\Musica\\Isola Aux).");
  const full = path.resolve(dir);
  if (!existingParent(full)) return fail("Il disco non esiste o non è collegato.");
  if (fs.existsSync(full) && !fs.statSync(full).isDirectory())
    return fail("Esiste già un file con questo nome.");
  if (create) {
    try {
      fs.mkdirSync(full, { recursive: true });
      const probe = path.join(full, `.isola-prova-${process.pid}-${Date.now()}`);
      fs.writeFileSync(probe, "ok");
      fs.rmSync(probe, { force: true });
    } catch {
      return fail("Non si può scrivere in questa cartella (permessi o disco protetto).");
    }
  }
  return { ok: true, error: null, freeBytes: freeBytes(full), songs: countSongs(full) };
}

export function readSettings(home: string): Settings | null {
  try {
    return parseSettings(fs.readFileSync(path.join(home, SETTINGS_FILE), "utf-8"));
  } catch {
    return null;
  }
}

/** Writes settings.json atomically (a half-written file would mean "first start"). */
export function writeSettings(home: string, folders: Folders): Settings {
  const settings = makeSettings(folders);
  fs.mkdirSync(home, { recursive: true });
  const file = path.join(home, SETTINGS_FILE);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), "utf-8");
  fs.renameSync(tmp, file);
  writeUninstallInfo(home, folders);
  return settings;
}

/** Writes the chosen folders as an INI file the uninstaller reads (ReadINIStr).
 * UTF-16 with BOM: Windows reads it as Unicode, so any name (accents...) works. */
export function writeUninstallInfo(home: string, folders: Folders): void {
  const lines = [
    "; Isola Aux: folders chosen by the user, read by the uninstaller",
    "[cartelle]",
    ...(["library", "exports", "work", "logs"] as const).map((k) => `${k}=${folders[k]}`),
    "",
  ];
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, UNINSTALL_INFO), `\ufeff${lines.join("\r\n")}`, "utf16le");
}

/** Creates `dir` if missing, marking it as the app's own (a folder that was already there,
 * e.g. the user's D:\temp, stays unmarked and is never deleted by the uninstaller).
 * An existing folder is marked too when it holds one of `ours` (made by an earlier version
 * of the app, e.g. the models' `torch` and `whisper`). */
export function ownDir(dir: string, ours: string[] = []): void {
  const mine = (): void =>
    fs.writeFileSync(
      path.join(dir, OWNED_MARKER),
      "Cartella creata da Isola Aux: la disinstallazione la puo' cancellare.\r\n",
    );
  if (fs.existsSync(dir)) {
    const marked = fs.existsSync(path.join(dir, OWNED_MARKER));
    if (!marked && ours.some((f) => fs.existsSync(path.join(dir, f)))) mine();
    return;
  }
  fs.mkdirSync(dir, { recursive: true });
  mine();
}

const same = (a: string, b: string) =>
  path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** True when `inner` is `outer` or inside it. */
export function isInside(inner: string, outer: string): boolean {
  const rel = path.relative(path.resolve(outer), path.resolve(inner));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function listFiles(dir: string): { file: string; size: number }[] {
  const st = fs.statSync(dir);
  if (!st.isDirectory()) return [{ file: dir, size: st.size }];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => listFiles(path.join(dir, e.name)));
}

/** Free space kept on the disk after a copy (as for the models). */
export const MOVE_MARGIN = 200 * 1024 * 1024;

/** A size as Windows shows it: MB, or GB with one decimal (Italian comma). */
export function formatSize(bytes: number): string {
  const mb = bytes / 1048576;
  if (mb < 1024) return `${Math.ceil(mb)} MB`;
  return `${(mb / 1024).toFixed(1).replace(".", ",")} GB`;
}

export interface MoveOptions {
  /** Tests: copy as if `to` were on another disk. */
  forceCopy?: boolean;
  /** Free bytes on the disk of a folder (tests simulate a full disk). */
  free?: (dir: string) => number | null;
}

export interface MoveProgress {
  done: number;
  total: number;
}

/**
 * Moves `items` (files or folders) from `from` to `to`. Same disk: a rename, instant.
 * Another disk: a copy with progress, then the originals are deleted; if the copy fails
 * the partial copy is removed and the originals stay. Items that do not exist are skipped.
 * Refuses when an item already exists in `to`, when `to` is inside one of the items, or
 * (before copying anything) when the other disk has not enough free space.
 */
export async function moveItems(
  from: string,
  to: string,
  items: string[],
  onProgress: (p: MoveProgress) => void = () => undefined,
  { forceCopy = false, free = freeBytes }: MoveOptions = {},
): Promise<void> {
  if (same(from, to)) return;
  const present = items.filter((i) => fs.existsSync(path.join(from, i)));
  for (const i of present) {
    if (isInside(to, path.join(from, i)))
      throw new Error("La nuova cartella è dentro quella da spostare.");
    if (fs.existsSync(path.join(to, i)))
      throw new Error(`Nella nuova cartella c'è già "${i}": non sovrascrivo nulla.`);
  }
  fs.mkdirSync(to, { recursive: true });

  const pending: string[] = [];
  for (const i of present) {
    if (forceCopy) {
      pending.push(i);
      continue;
    }
    try {
      fs.renameSync(path.join(from, i), path.join(to, i));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
      pending.push(i); // another disk: copy below
    }
  }
  if (pending.length === 0) {
    onProgress({ done: 1, total: 1 });
    return;
  }

  const files = pending.flatMap((i) =>
    listFiles(path.join(from, i)).map((f) => ({ ...f, item: i })),
  );
  const total = files.reduce((n, f) => n + f.size, 0) || 1;
  const available = free(to);
  if (available !== null && available < total + MOVE_MARGIN)
    throw new Error(
      `Spazio insufficiente in ${to}: servono ${formatSize(total + MOVE_MARGIN)}, ` +
        `liberi ${formatSize(available)}. Non ho spostato nulla: libera spazio o scegli ` +
        "un'altra cartella.",
    );
  let done = 0;
  onProgress({ done, total });
  try {
    for (const f of files) {
      const target = path.join(to, path.relative(from, f.file));
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      await fs.promises.copyFile(f.file, target, fs.constants.COPYFILE_EXCL);
      if ((await fs.promises.stat(target)).size !== f.size)
        throw new Error(`copia incompleta: ${f.file}`);
      done += f.size;
      onProgress({ done, total });
    }
  } catch (e) {
    for (const i of pending) fs.rmSync(path.join(to, i), { recursive: true, force: true });
    throw e;
  }
  for (const i of pending) fs.rmSync(path.join(from, i), { recursive: true, force: true });
}
