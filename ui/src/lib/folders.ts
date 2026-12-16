// Folder choices of the installed version: labels, free-space warnings, what changes.
import type { FolderCheck, FolderKey, Folders } from "./api";

export const FOLDER_ORDER: FolderKey[] = ["library", "exports", "work", "logs"];

export const FOLDER_INFO: Record<FolderKey, { label: string; hint: string; minGb: number }> = {
  library: {
    label: "Libreria dei brani",
    hint: "Tracce separate, analisi e playlist. Circa 200 MB per brano: anche un disco esterno.",
    minGb: 5,
  },
  exports: {
    label: "Cartella degli export",
    hint: "Dove l'app propone di salvare mix, tracce e PDF (si può cambiare a ogni export).",
    minGb: 1,
  },
  work: {
    label: "Cartella di lavoro",
    hint: "Modelli AI (circa 0,6 GB, scaricati al primo avvio) e file temporanei.",
    minGb: 3,
  },
  logs: {
    label: "Cartella dei log",
    hint: "File di diagnosi, piccoli: servono se qualcosa non funziona.",
    minGb: 0,
  },
};

/** 1536 -> "1,5 KB"; 7.3e9 -> "6,8 GB". */
export function formatBytes(bytes: number): string {
  const units = ["byte", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  const digits = u === 0 || v >= 100 ? 0 : 1;
  return `${v.toFixed(digits).replace(".", ",")} ${units[u]}`;
}

/** A warning when the disk of `key` has less free space than it needs, else null. */
export function spaceWarning(key: FolderKey, check: FolderCheck | undefined): string | null {
  if (!check?.ok || check.freeBytes === null) return null;
  const min = FOLDER_INFO[key].minGb;
  if (min > 0 && check.freeBytes < min * 1024 ** 3)
    return `Poco spazio libero (${formatBytes(check.freeBytes)}): ne servono almeno ${min} GB.`;
  return null;
}

const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
export const sameFolder = (a: string, b: string) => norm(a) === norm(b);

export function changedKeys(before: Folders, after: Folders): FolderKey[] {
  return FOLDER_ORDER.filter((k) => !sameFolder(before[k], after[k]));
}

/**
 * Library moved to another folder: may the songs be moved there? Not when the new folder
 * already holds a library (it would be opened as it is) or the old one is empty.
 */
export function libraryChoice(
  before: Folders,
  after: Folders,
  songsBefore: number,
  target: FolderCheck | undefined,
): "none" | "move-or-use" | "use-existing" {
  if (sameFolder(before.library, after.library)) return "none";
  if ((target?.songs ?? 0) > 0) return "use-existing";
  return songsBefore > 0 ? "move-or-use" : "none";
}
