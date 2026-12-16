import path from "node:path";
import { describe, expect, it } from "vitest";
import { backendEnv, resolvePaths, safeJoin } from "./paths";

describe("app paths", () => {
  it("defaults live inside the project root, profile included", () => {
    const bundle = path.resolve("/progetto/dist/app");
    const p = resolvePaths({}, bundle);
    expect(p.root).toBe(path.resolve("/progetto"));
    expect(p.data).toBe(path.resolve("/progetto/data"));
    expect(p.userData.startsWith(p.data)).toBe(true);
    expect(p.ui).toBe(path.resolve("/progetto/dist/ui"));
    expect(p.cache).toBe(path.resolve("/progetto/.cache"));
  });

  it("environment variables win", () => {
    const p = resolvePaths(
      { ISOLA_ROOT: "/r", ISOLA_DATA_DIR: "/lib", ISOLA_PYTHON: "/py/python.exe" },
      "/x",
    );
    expect(p.data).toBe(path.resolve("/lib"));
    expect(p.python).toBe(path.resolve("/py/python.exe"));
    expect(p.logs).toBe(path.resolve("/r/logs"));
  });

  it("portable: everything inside the program folder, runtime in resources", () => {
    const exeDir = path.resolve("/usb/Isola Aux");
    const resourcesDir = path.join(exeDir, "resources");
    const p = resolvePaths(
      { ISOLA_ROOT: "/ignored" },
      path.join(resourcesDir, "app.asar", "dist", "app"),
      {
        exeDir,
        resourcesDir,
        portable: true,
      },
    );
    expect(p.portable).toBe(true);
    expect(p.ui).toBe(path.join(resourcesDir, "app.asar", "dist", "ui"));
    expect(p.python).toBe(path.join(resourcesDir, "runtime", "python", "python.exe"));
    expect(p.workDir).toBe(path.join(resourcesDir, "runtime"));
    for (const dir of [p.data, p.exports!, p.logs, p.temp, p.cache, p.userData]) {
      expect(path.relative(exeDir, dir).startsWith("..")).toBe(false);
    }
    expect(p.data).toBe(path.join(exeDir, "Dati"));
    expect(p.exports).toBe(path.join(exeDir, "Export"));
  });

  it("backend environment: model caches and temp in our folders, user Python settings dropped", () => {
    const exeDir = path.resolve("/usb/Isola Aux");
    const p = resolvePaths({}, "/x/dist/app", {
      exeDir,
      resourcesDir: path.join(exeDir, "resources"),
      portable: true,
    });
    const env = backendEnv(
      { PYTHONPATH: "C:/altro", PYTHONHOME: "C:/py", TORCH_HOME: "C:/u/.cache", PATH: "x" },
      p,
      true,
    );
    expect(env.PYTHONPATH).toBeUndefined();
    expect(env.PYTHONHOME).toBeUndefined();
    expect(env.TORCH_HOME).toBe(path.join(p.cache, "torch"));
    expect(env.TEMP).toBe(p.temp);
    expect(env.ISOLA_EXPORT_DIR).toBe(p.exports);
    expect(env.ISOLA_FFMPEG).toBe(path.join(p.ffmpeg!, "ffmpeg.exe"));
    expect(env.PATH).toBe("x");
    // development: backend code from the project, ffmpeg from tools/ (no override)
    const dev = resolvePaths({}, path.resolve("/progetto/dist/app"));
    const devEnv = backendEnv({}, dev, false);
    const modules = [path.resolve("/progetto/backend")];
    expect(devEnv.PYTHONPATH).toBe(modules.join(path.delimiter));
    expect(devEnv.ISOLA_FFMPEG).toBeUndefined();
    expect(devEnv.ISOLA_EXPORT_DIR).toBeUndefined();
  });

  it("safeJoin refuses to leave the base folder", () => {
    const base = path.resolve("/ui");
    expect(safeJoin(base, "/assets/a.js")).toBe(path.join(base, "assets", "a.js"));
    expect(safeJoin(base, "/../secret.txt")).toBeNull();
    expect(safeJoin(base, "/%2e%2e/secret.txt")).toBeNull();
  });
});
