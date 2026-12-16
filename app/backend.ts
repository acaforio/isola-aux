// Starts the Python backend (FastAPI) as a child process and stops it with the app.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { backendEnv, type AppPaths } from "./paths";

export class Backend {
  readonly url: string;
  private proc: ChildProcess | null = null;
  private reused = false;

  /** True when an already running backend was found and used (development). */
  get isReused(): boolean {
    return this.reused;
  }

  constructor(
    private readonly paths: AppPaths,
    readonly port: number,
    private readonly log: (msg: string) => void,
    private readonly packaged = false,
  ) {
    this.url = `http://127.0.0.1:${port}`;
  }

  async healthy(timeoutMs = 800): Promise<boolean> {
    try {
      const r = await fetch(`${this.url}/api/health`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      return r.ok;
    } catch {
      return false;
    }
  }

  /** Resolves when the API answers; rejects after `timeoutMs`. */
  async start(timeoutMs = 90_000): Promise<void> {
    if (await this.healthy()) {
      this.reused = true;
      this.log(`backend gia' attivo su ${this.url}: lo riuso`);
      return;
    }
    if (!fs.existsSync(this.paths.python)) {
      throw new Error(
        this.packaged
          ? `Componenti dell'app mancanti (${this.paths.python}): estrarre di nuovo la cartella.`
          : `Python del progetto non trovato (${this.paths.python}). Eseguire setup.ps1.`,
      );
    }
    const env = backendEnv(process.env, this.paths, this.packaged);
    const args = ["-m", "isola_aux", "serve", "--port", String(this.port), "--watch-stdin"];
    this.log(`avvio backend: ${this.paths.python} ${args.join(" ")}`);
    const proc = spawn(this.paths.python, args, {
      cwd: this.paths.workDir,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.proc = proc;
    const out = fs.createWriteStream(path.join(this.paths.logs, "backend-console.log"), {
      flags: "a",
    });
    proc.stdout?.pipe(out);
    proc.stderr?.pipe(out);
    let exited = false;
    proc.on("exit", (code) => {
      exited = true;
      this.log(`backend terminato (codice ${code})`);
      if (this.proc === proc) this.proc = null;
    });

    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      if (exited)
        throw new Error("Il backend si e' chiuso durante l'avvio: vedere logs/backend-console.log");
      if (await this.healthy()) {
        this.log(`backend pronto in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
        return;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error("Il backend non risponde: vedere logs/backend-console.log");
  }

  /** Stops the backend and waits until the process is gone (port and files released). */
  async stopAndWait(timeoutMs = 5000): Promise<void> {
    const p = this.proc;
    if (this.reused || !p) return;
    const gone = new Promise<void>((resolve) => {
      if (p.exitCode !== null) resolve();
      else p.once("exit", () => resolve());
    });
    this.stop();
    await Promise.race([gone, new Promise((r) => setTimeout(r, timeoutMs))]);
    if (p.exitCode === null) {
      p.kill();
      await Promise.race([gone, new Promise((r) => setTimeout(r, 2000))]);
    }
  }

  stop(): void {
    if (this.reused || !this.proc) return;
    // closing stdin makes the backend exit by itself (--watch-stdin); kill as a fallback
    this.proc.stdin?.end();
    const p = this.proc;
    setTimeout(() => {
      if (p.exitCode === null) p.kill();
    }, 1500).unref();
    this.proc = null;
  }
}
