// Single source of truth for every filesystem location used by the Electron side.
// Development: values come from the ISOLA_* variables set by scripts/env.ps1, with
// defaults inside the project root.
// Packaged app (Phase 10):
// - portable (a PORTABLE_MARKER file next to the exe): everything lives in the program
//   folder (`Dati\`, `Export\`), so the whole folder can move (USB stick);
// - installed: folders chosen by the user in the first-start wizard, saved in
//   settings.json in the app home (%LOCALAPPDATA%\Isola Aux), which also keeps the
//   Electron profile. Development can simulate it with ISOLA_INSTALLED_HOME (e2e tests).
// The backend runtime (Python + libraries + ffmpeg) is in `resources\runtime`.
import path from "node:path";

/** Folders chosen by the user (installed version). */
export interface Folders {
  /** Song library: `brani\` and `libreria.json` (the backend's data folder). */
  library: string;
  /** Default export folder. */
  exports: string;
  /** Downloaded models (`modelli\`) and temporary files (`temp\`). */
  work: string;
  logs: string;
}
export const FOLDER_KEYS = ["library", "exports", "work", "logs"] as const;

export const SETTINGS_FILE = "settings.json";
export const SETTINGS_VERSION = 1;

export interface Settings {
  schema_version: number;
  folders: Folders;
  /** Same folders in the backend's own keys (isola_aux.paths reads them as a fallback). */
  paths: { data: string; exports: string; temp: string; cache: string; logs: string };
}

/** Where the installed app keeps settings.json and its profile, and the user's Documents. */
export interface Installed {
  home: string;
  documents: string;
  /** null: first start, the folder wizard has to run. */
  settings: Settings | null;
}

/** Folders proposed by the wizard (decision of 10/12/2026). */
export function defaultFolders(home: string, documents: string): Folders {
  const lib = path.join(documents, "Isola Aux");
  return {
    library: lib,
    exports: path.join(lib, "Export"),
    work: home,
    logs: path.join(home, "log"),
  };
}

export const modelsDir = (work: string) => path.join(work, "modelli");
export const tempDir = (work: string) => path.join(work, "temp");

export function makeSettings(folders: Folders): Settings {
  const f = Object.fromEntries(
    FOLDER_KEYS.map((k) => [k, path.resolve(folders[k])]),
  ) as unknown as Folders;
  return {
    schema_version: SETTINGS_VERSION,
    folders: f,
    paths: {
      data: f.library,
      exports: f.exports,
      temp: tempDir(f.work),
      cache: modelsDir(f.work),
      logs: f.logs,
    },
  };
}

/** settings.json content -> Settings; null when missing, damaged or not understood. */
export function parseSettings(text: string | null): Settings | null {
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as { schema_version?: unknown; folders?: Record<string, unknown> };
  if (r.schema_version !== SETTINGS_VERSION || typeof r.folders !== "object" || !r.folders)
    return null;
  const folders = r.folders;
  for (const k of FOLDER_KEYS) {
    const v = folders[k];
    if (typeof v !== "string" || !path.isAbsolute(v)) return null;
  }
  return makeSettings(folders as unknown as Folders);
}

/** File next to the exe that marks the portable version. */
export const PORTABLE_MARKER = "ISOLA-PORTABLE.txt";

export interface AppPaths {
  root: string;
  ui: string;
  assets: string;
  backend: string;
  python: string;
  /** Working directory of the backend process. */
  workDir: string;
  /** ffmpeg folder of the packaged runtime (dev: null, the backend uses tools/ffmpeg). */
  ffmpeg: string | null;
  data: string;
  /** Default export folder (dev: null, the backend default `data/export`). */
  exports: string | null;
  logs: string;
  temp: string;
  /** Downloaded AI models and other caches. */
  cache: string;
  /** Electron profile (cache, local storage): kept inside the data folder, never %APPDATA%. */
  userData: string;
  portable: boolean;
  mode: "dev" | "portable" | "installed";
  /** Installed version on first start: no folders yet, the backend must not start. */
  needsSetup: boolean;
  /** Installed version: the app home (settings.json, profile). */
  home: string | null;
  /** Installed version: the chosen folders, or the proposed ones while needsSetup. */
  folders: Folders | null;
}

type Env = Record<string, string | undefined>;

/** Where the packaged app runs from; undefined in development. */
export interface Packaged {
  /** Folder of the exe. */
  exeDir: string;
  /** Electron's `process.resourcesPath`. */
  resourcesDir: string;
  /** True when PORTABLE_MARKER exists next to the exe. */
  portable: boolean;
}

/**
 * @param bundleDir folder of the compiled main process (dist/app, inside app.asar when packaged)
 */
export function resolvePaths(
  env: Env,
  bundleDir: string,
  packaged?: Packaged,
  installed?: Installed,
): AppPaths {
  const base = runtimePaths(env, bundleDir, packaged);
  if (installed && !packaged?.portable) {
    const needsSetup = installed.settings === null;
    const folders =
      installed.settings?.folders ?? defaultFolders(installed.home, installed.documents);
    return {
      ...base,
      data: folders.library,
      exports: folders.exports,
      // before the wizard nothing is written in the proposed folders: log and temp in home
      logs: needsSetup ? path.join(installed.home, "log") : folders.logs,
      temp: needsSetup ? path.join(installed.home, "temp") : tempDir(folders.work),
      cache: modelsDir(folders.work),
      userData: path.join(installed.home, "profilo"),
      portable: false,
      mode: "installed",
      needsSetup,
      home: installed.home,
      folders,
    };
  }
  return base;
}

function runtimePaths(env: Env, bundleDir: string, packaged?: Packaged): AppPaths {
  const root = path.resolve(
    packaged
      ? path.join(bundleDir, "..", "..")
      : env.ISOLA_ROOT || path.join(bundleDir, "..", ".."),
  );
  const ui = path.join(root, "dist", "ui");
  const assets = path.join(bundleDir, "assets");
  const pick = (name: string, fallback: string) => path.resolve(env[name] || fallback);

  if (packaged) {
    const runtime = path.join(packaged.resourcesDir, "runtime");
    // portable: everything next to the exe (the installed version replaces these folders)
    const base = packaged.exeDir;
    const data = pick("ISOLA_DATA_DIR", path.join(base, "Dati"));
    return {
      root,
      ui,
      assets,
      backend: path.join(runtime, "backend"),
      python: pick("ISOLA_PYTHON", path.join(runtime, "python", "python.exe")),
      workDir: runtime,
      ffmpeg: path.join(runtime, "ffmpeg"),
      data,
      exports: pick("ISOLA_EXPORT_DIR", path.join(base, "Export")),
      logs: pick("ISOLA_LOG_DIR", path.join(data, "log")),
      temp: pick("ISOLA_TEMP_DIR", path.join(data, "temp")),
      cache: pick("ISOLA_CACHE_DIR", path.join(data, "modelli")),
      userData: path.join(data, "app"),
      portable: packaged.portable,
      mode: "portable",
      needsSetup: false,
      home: null,
      folders: null,
    };
  }

  const data = pick("ISOLA_DATA_DIR", path.join(root, "data"));
  return {
    root,
    ui,
    assets,
    backend: path.join(root, "backend"),
    python: pick("ISOLA_PYTHON", path.join(root, ".venv", "Scripts", "python.exe")),
    workDir: root,
    ffmpeg: null,
    data,
    exports: env.ISOLA_EXPORT_DIR ? path.resolve(env.ISOLA_EXPORT_DIR) : null,
    logs: pick("ISOLA_LOG_DIR", path.join(root, "logs")),
    temp: pick("ISOLA_TEMP_DIR", path.join(root, "temp")),
    cache: pick("ISOLA_CACHE_DIR", path.join(root, ".cache")),
    userData: path.join(data, "app"),
    portable: false,
    mode: "dev",
    needsSetup: false,
    home: null,
    folders: null,
  };
}

/**
 * Environment of the backend process: every folder it may write to, model caches
 * included, so nothing ends up in %TEMP%, %USERPROFILE%\.cache or %APPDATA%.
 */
export function backendEnv(base: Env, paths: AppPaths, packaged: boolean): Env {
  const env: Env = {
    ...base,
    PYTHONUNBUFFERED: "1",
    PYTHONUTF8: "1",
    ISOLA_DATA_DIR: paths.data,
    ISOLA_LOG_DIR: paths.logs,
    ISOLA_TEMP_DIR: paths.temp,
    ISOLA_CACHE_DIR: paths.cache,
    TORCH_HOME: path.join(paths.cache, "torch"),
    HF_HOME: path.join(paths.cache, "huggingface"),
    XDG_CACHE_HOME: paths.cache,
    NUMBA_CACHE_DIR: path.join(paths.cache, "numba"),
    TEMP: paths.temp,
    TMP: paths.temp,
  };
  if (paths.exports) env.ISOLA_EXPORT_DIR = paths.exports;
  if (paths.ffmpeg) {
    env.ISOLA_FFMPEG = path.join(paths.ffmpeg, "ffmpeg.exe");
    env.ISOLA_FFPROBE = path.join(paths.ffmpeg, "ffprobe.exe");
  }
  if (packaged) {
    // the runtime has a fixed search path (python311._pth): drop the user's Python settings
    delete env.PYTHONPATH;
    delete env.PYTHONHOME;
  } else {
    const modules = [paths.backend];
    env.PYTHONPATH = modules.join(path.delimiter);
  }
  return env;
}

/** Resolve a request path under `base`; null when it would escape it. */
export function safeJoin(base: string, requestPath: string): string | null {
  const decoded = decodeURIComponent(requestPath).replace(/^\/+/, "");
  const full = path.resolve(base, decoded);
  const rel = path.relative(base, full);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return full;
}
