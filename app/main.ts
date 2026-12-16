// Electron main process: window, app:// protocol for the UI, backend lifecycle, IPC.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from "electron";
import { Backend } from "./backend";
import {
  checkFolder,
  hasLibrary,
  isInside,
  LIBRARY_ITEMS,
  MODEL_ITEMS,
  moveItems,
  readSettings,
  ownDir,
  writeSettings,
  writeUninstallInfo,
  type MoveProgress,
} from "./folders";
import {
  defaultFolders,
  FOLDER_KEYS,
  modelsDir,
  PORTABLE_MARKER,
  resolvePaths,
  safeJoin,
  type AppPaths,
  type Folders,
  type Installed,
  type Packaged,
} from "./paths";

const exeDir = path.dirname(process.execPath);
const packaged: Packaged | undefined = app.isPackaged
  ? {
      exeDir,
      resourcesDir: process.resourcesPath,
      portable: fs.existsSync(path.join(exeDir, PORTABLE_MARKER)),
    }
  : undefined;
// Installed version (not portable): settings.json and profile in %LOCALAPPDATA%\Isola Aux.
// ISOLA_INSTALLED_HOME / ISOLA_DOCUMENTS simulate it in development (e2e tests).
const installedHome: string | null = process.env.ISOLA_INSTALLED_HOME
  ? path.resolve(process.env.ISOLA_INSTALLED_HOME)
  : packaged && !packaged.portable
    ? path.join(process.env.LOCALAPPDATA || app.getPath("appData"), "Isola Aux")
    : null;
const documents = process.env.ISOLA_DOCUMENTS
  ? path.resolve(process.env.ISOLA_DOCUMENTS)
  : app.getPath("documents");
function installedInfo(): Installed | undefined {
  return installedHome
    ? { home: installedHome, documents, settings: readSettings(installedHome) }
    : undefined;
}
let paths: AppPaths = resolvePaths(process.env, __dirname, packaged, installedInfo());
const DEV_URL = process.env.ISOLA_DEV_URL; // set by scripts/dev.mjs (Vite dev server)
const BG = "#0c141b"; // background of the logo
const AUTHOR_URL = "https://www.linkedin.com/in/alessandrocaforio/";

// Everything Electron writes stays inside the chosen folders (never %APPDATA%).
function useLogAndTemp(): void {
  if (paths.mode === "installed" && !paths.needsSetup) {
    // folders the uninstaller may delete: only when the app creates them (app/installer.nsh)
    ownDir(paths.temp);
    ownDir(paths.cache, ["torch", "whisper"]);
    ownDir(path.join(paths.logs, "crash"));
    // the chosen folders, also for installations made before cartelle.ini existed
    if (installedHome && paths.folders) writeUninstallInfo(installedHome, paths.folders);
  }
  for (const dir of [paths.logs, paths.temp]) fs.mkdirSync(dir, { recursive: true });
  app.setPath("logs", paths.logs);
  app.setPath("crashDumps", path.join(paths.logs, "crash"));
  app.setPath("temp", paths.temp);
}
fs.mkdirSync(paths.userData, { recursive: true });
app.setPath("userData", paths.userData);
app.setPath("sessionData", paths.userData);
useLogAndTemp();
// Audio must start without waiting for a click inside the page.
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

function log(msg: string): void {
  const line = `${new Date().toISOString()} ${msg}\n`;
  fs.appendFile(path.join(paths.logs, "app.log"), line, () => undefined);
}

const PORT = Number(process.env.ISOLA_PORT || 8766);
let backend = new Backend(paths, PORT, log, !!packaged);
let backendError: string | null = null;
let backendReady: Promise<void> = Promise.resolve();
function startBackend(): void {
  backend = new Backend(paths, PORT, log, !!packaged);
  backendError = null;
  backendReady = backend.start().catch((e: Error) => {
    backendError = e.message;
    log(`ERRORE backend: ${e.message}`);
  });
}
// installed version on first start: the backend waits for the folder wizard
if (!paths.needsSetup) startBackend();

const FOLDER_LABELS: Record<keyof Folders, string> = {
  library: "Libreria dei brani",
  exports: "Cartella degli export",
  work: "Cartella di lavoro",
  logs: "Cartella dei log",
};
const sameFolder = (a: string, b: string) =>
  path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

async function activeJobs(): Promise<number> {
  if (paths.needsSetup) return 0;
  try {
    const r = await fetch(`${backend.url}/api/jobs`, { signal: AbortSignal.timeout(3000) });
    const jobs = (await r.json()) as { state: string }[];
    return jobs.filter((j) => j.state === "in_coda" || j.state === "in_corso").length;
  } catch {
    return 0;
  }
}

/**
 * Installed version: saves the chosen folders (wizard or Settings -> Folders) and restarts
 * the backend on them. `libraryAction` "move" carries the songs to the new library folder,
 * "use" opens the new folder as it is (a new library, or one already there). Downloaded
 * models follow the work folder. On error nothing changes and the old backend comes back.
 */
async function applyFolders(next: Folders, libraryAction: "move" | "use"): Promise<void> {
  if (paths.mode !== "installed" || !installedHome)
    throw new Error("Le cartelle si cambiano solo nella versione installata.");
  for (const k of FOLDER_KEYS) {
    if (typeof next?.[k] !== "string") throw new Error("richiesta non valida");
  }
  const prev = paths.needsSetup ? null : paths.folders;
  const moveLibrary = !!prev && libraryAction === "move" && !sameFolder(prev.library, next.library);
  if (moveLibrary) {
    if (isInside(next.library, prev.library) || isInside(prev.library, next.library))
      throw new Error(
        "La nuova libreria non può stare dentro quella attuale (o il contrario): scegli un'altra cartella.",
      );
    if (hasLibrary(next.library))
      throw new Error(
        'Nella nuova cartella c\'è già una libreria: scegli "Usa la nuova cartella" per aprirla.',
      );
  }
  if (backend.isReused)
    throw new Error("Il motore di elaborazione è stato avviato da fuori: chiudilo prima.");
  if ((await activeJobs()) > 0)
    throw new Error("Ci sono elaborazioni in corso: aspetta che finiscano o annullale.");
  for (const k of FOLDER_KEYS) {
    const c = checkFolder(next[k], true);
    if (!c.ok) throw new Error(`${FOLDER_LABELS[k]}: ${c.error}`);
  }

  const send = (phase: string) => (p: MoveProgress) =>
    win?.webContents.send("isola:folders-progress", { phase, ...p });
  if (!paths.needsSetup) await backend.stopAndWait();
  try {
    if (moveLibrary) {
      log(`sposto la libreria: ${prev.library} -> ${next.library}`);
      await moveItems(prev.library, next.library, LIBRARY_ITEMS, send("libreria"));
    }
    if (prev && !sameFolder(prev.work, next.work) && !fs.existsSync(modelsDir(next.work))) {
      log(`sposto i modelli: ${prev.work} -> ${next.work}`);
      await moveItems(prev.work, next.work, MODEL_ITEMS, send("modelli"));
    }
    writeSettings(installedHome, next);
  } catch (e) {
    log(`cambio cartelle non riuscito: ${(e as Error).message}`);
    if (!paths.needsSetup) startBackend();
    throw e;
  }
  paths = resolvePaths(process.env, __dirname, packaged, installedInfo());
  useLogAndTemp();
  log(`cartelle: ${JSON.stringify(paths.folders)}`);
  startBackend();
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let win: BrowserWindow | null = null;

function createWindow(): void {
  win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 680,
    show: false,
    backgroundColor: BG,
    title: "Isola Aux",
    // .ico carries 16..256 px versions: crisp in the taskbar and title bar
    icon: path.join(paths.assets, process.platform === "win32" ? "icon.ico" : "icon.png"),
    titleBarStyle: "hidden",
    titleBarOverlay: { color: BG, symbolColor: "#9fb1c4", height: 44 },
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.once("ready-to-show", () => win?.show());
  // No navigation away from the app, external links open in the browser.
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith("app://") && !(DEV_URL && url.startsWith(DEV_URL))) e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("render-process-gone", (_e, details) =>
    log(`renderer terminato: ${details.reason}`),
  );
  win.webContents.on("console-message", (e) => {
    if (e.level === "error" || e.level === "warning") log(`[console ${e.level}] ${e.message}`);
  });
  void win.loadURL(DEV_URL || "app://isola/index.html");
}

app.on("second-instance", () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(() => {
  protocol.handle("app", async (request) => {
    const { pathname } = new URL(request.url);
    const file = safeJoin(paths.ui, pathname === "/" ? "index.html" : pathname);
    if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return new Response("non trovato", { status: 404 });
    }
    return net.fetch(pathToFileURL(file).toString());
  });

  ipcMain.on("isola:log", (_e, msg: unknown) => log(`[pagina] ${String(msg).slice(0, 2000)}`));

  ipcMain.handle("isola:config", async () => {
    if (!paths.needsSetup) await backendReady;
    return {
      backendUrl: backend.url,
      backendError,
      version: app.getVersion(),
      mode: paths.mode,
      needsSetup: paths.needsSetup,
      folders: paths.folders ?? {
        library: paths.data,
        exports: paths.exports ?? path.join(paths.data, "export"),
        work: paths.cache,
        logs: paths.logs,
      },
      defaults: installedHome ? defaultFolders(installedHome, documents) : null,
    };
  });

  ipcMain.handle("isola:check-folder", (_e, dir: unknown) => checkFolder(String(dir ?? ""), false));

  ipcMain.handle("isola:apply-folders", async (_e, folders: unknown, action: unknown) => {
    try {
      await applyFolders(folders as Folders, action === "move" ? "move" : "use");
      return { ok: true, error: null };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  });

  // the About window's link: only this address, never one coming from the page
  ipcMain.handle("isola:open-author", () => shell.openExternal(AUTHOR_URL));

  ipcMain.handle("isola:pick-file", async () => {
    const res = await dialog.showOpenDialog(win!, {
      title: "Scegli un brano o un video",
      properties: ["openFile"],
      filters: [
        {
          name: "Audio e video",
          extensions: [
            "mp3",
            "wav",
            "flac",
            "m4a",
            "aac",
            "ogg",
            "opus",
            "wma",
            "mp4",
            "mkv",
            "mov",
            "avi",
            "webm",
          ],
        },
        { name: "Tutti i file", extensions: ["*"] },
      ],
    });
    return res.canceled ? null : res.filePaths[0];
  });

  ipcMain.handle("isola:pick-folder", async (_e, start: unknown) => {
    const res = await dialog.showOpenDialog(win!, {
      title: "Scegli una cartella",
      defaultPath: typeof start === "string" && start ? start : undefined,
      properties: ["openDirectory", "createDirectory"],
    });
    return res.canceled ? null : res.filePaths[0];
  });

  // An exported file or folder: shown in Explorer (a file is selected in its folder).
  ipcMain.handle("isola:show-path", async (_e, target: unknown) => {
    if (typeof target !== "string" || !path.isAbsolute(target) || !fs.existsSync(target))
      return false;
    if (fs.statSync(target).isDirectory()) return (await shell.openPath(target)) === "";
    shell.showItemInFolder(target);
    return true;
  });

  ipcMain.handle("isola:save-pdf", async (_e, html: unknown, folder: unknown, name: unknown) => {
    if (typeof html !== "string" || typeof folder !== "string" || typeof name !== "string")
      throw new Error("richiesta non valida");
    if (!path.isAbsolute(folder)) throw new Error("cartella non valida");
    fs.mkdirSync(folder, { recursive: true });
    return savePdf(html, uniquePath(path.join(folder, `${safeFileName(name)}.pdf`)));
  });

  createWindow();
  log(
    `avvio Isola Aux ${app.getVersion()} (${paths.mode}${paths.needsSetup ? ", primo avvio" : ""}, dati: ${paths.data})`,
  );
});

/** A name Windows accepts for a file (same rules as the backend export). */
function safeFileName(name: string): string {
  const clean = name
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[ .]+|[ .]+$/g, "")
    .slice(0, 120);
  return clean || "accordi";
}

/** `file`, or `name (2).ext`... when it exists. */
function uniquePath(file: string): string {
  if (!fs.existsSync(file)) return file;
  const ext = path.extname(file);
  const base = file.slice(0, -ext.length);
  for (let n = 2; n < 1000; n++) {
    const candidate = `${base} (${n})${ext}`;
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error("troppi file con lo stesso nome");
}

/** Prints a self-contained page (no scripts) to an A4 PDF. Returns the file written. */
async function savePdf(html: string, file: string): Promise<string> {
  const page = path.join(paths.temp, `accordi-${Date.now()}.html`);
  fs.writeFileSync(page, html, "utf-8");
  const pdfWin = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, javascript: false },
  });
  try {
    await pdfWin.loadFile(page);
    const data = await pdfWin.webContents.printToPDF({
      pageSize: "A4",
      printBackground: true,
      preferCSSPageSize: true,
    });
    fs.writeFileSync(file, data);
    log(`PDF degli accordi: ${file}`);
    return file;
  } finally {
    pdfWin.destroy();
    fs.rm(page, { force: true }, () => undefined);
  }
}

app.on("window-all-closed", () => app.quit());
app.on("will-quit", () => backend.stop());
