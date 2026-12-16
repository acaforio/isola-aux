// End-to-end of the INSTALLED version's folders, simulated in development:
// ISOLA_INSTALLED_HOME stands for %LOCALAPPDATA%\Isola Aux and ISOLA_DOCUMENTS for the
// user's Documents, both inside temp/. First start wizard (finding a library left by a
// previous installation), the AI models download (from a local server standing in for
// the internet: the first attempt fails, "Riprova" works), then Settings -> Folders
// moving the library, then a restart.
import { _electron as electron, expect, test, type ElectronApplication } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = path.join(root, "temp", "e2e-screens");
const python = path.join(root, ".venv", "Scripts", "python.exe");
const base = path.join(root, "temp", "e2e-installato");
const home = path.join(base, "AppData", "Isola Aux");
const documents = path.join(base, "Documenti");
let mirror = "";

/** Stands in for the models' servers: serves `size` bytes per file, slowly enough to see
 * the progress bar; the very first request fails (no internet). */
async function modelServer(sizes: Record<string, number>) {
  let first = true;
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent((req.url ?? "").slice(1));
    const size = sizes[name];
    if (first || size === undefined) {
      first = false;
      res.writeHead(503).end();
      return;
    }
    res.writeHead(200, { "content-length": size });
    const chunk = Buffer.alloc(1 << 20);
    let left = size;
    const send = () => {
      if (left <= 0) return void res.end();
      const n = Math.min(left, chunk.length);
      left -= n;
      res.write(chunk.subarray(0, n));
      setTimeout(send, 60);
    };
    send();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` };
}

async function launch() {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    // the development folders of env.ps1 must not leak into the installed version
    if (v !== undefined && !/^ISOLA_(DATA|EXPORT|LOG|TEMP|CACHE)_DIR$/.test(k)) env[k] = v;
  }
  const app = await electron.launch({
    args: [root],
    env: {
      ...env,
      ISOLA_ROOT: root,
      ISOLA_INSTALLED_HOME: home,
      ISOLA_DOCUMENTS: documents,
      ISOLA_PORT: "8796",
      ISOLA_MODELS_MIRROR: mirror,
    },
  });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1480, height: 900 }).catch(() => undefined);
  return { app, page };
}

/** The next folder chooser returns `dir` (no native dialog in a test). */
const nextPick = (app: ElectronApplication, dir: string) =>
  app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [chosen],
    })) as unknown as typeof dialog.showOpenDialog;
  }, dir);

test("installed: first start folders, moving the library, restart", async () => {
  fs.rmSync(base, { recursive: true, force: true });
  // a library left by a previous installation in the proposed folder
  const proposed = path.join(documents, "Isola Aux");
  execFileSync(python, [path.join(root, "tests", "fixtures", "brano_finto.py"), proposed]);
  const work = path.join(base, "Lavoro");
  // two models already there (fake files): only the separation one (55 MB) is downloaded
  const models = path.join(work, "modelli");
  const hub = path.join(models, "torch", "hub", "checkpoints");
  const whisper = path.join(models, "whisper", "faster-whisper-small");
  fs.mkdirSync(hub, { recursive: true });
  fs.mkdirSync(whisper, { recursive: true });
  fs.writeFileSync(path.join(hub, "beat_this-final0.ckpt"), "x");
  for (const f of ["config.json", "tokenizer.json", "vocabulary.txt", "model.bin"])
    fs.writeFileSync(path.join(whisper, f), "x");
  const separation = "5c90dfd2-34c22ccb.th";
  const { server, url } = await modelServer({ [separation]: 54_996_327 });
  mirror = url;

  let { app, page } = await launch();
  try {
    // first of all the terms of use, accepted once
    const terms = page.getByTestId("condizioni");
    await expect(terms).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("primo-avvio")).toHaveCount(0);
    await expect(terms).toContainText("Uso consentito e responsabilità");
    await expect(terms).toContainText("senza il permesso di chi ne ha i diritti");
    await page.screenshot({ path: path.join(shots, "19-condizioni.png") });
    await page.getByTestId("condizioni-accetto").click();

    const wizard = page.getByTestId("primo-avvio");
    await expect(wizard).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("cartella-library-percorso")).toHaveText(proposed);
    await expect(page.getByTestId("cartella-exports-percorso")).toHaveText(
      path.join(proposed, "Export"),
    );
    await expect(page.getByTestId("cartella-work-percorso")).toHaveText(home);
    await expect(page.getByTestId("cartella-library-brani")).toContainText("1 brano");
    // the work folder elsewhere ("Cambia…")
    await nextPick(app, work);
    await page.getByTestId("cartella-work-cambia").click();
    await expect(page.getByTestId("cartella-work-percorso")).toHaveText(work);
    await page.screenshot({ path: path.join(shots, "20-primo-avvio.png") });
    await page.getByTestId("primo-avvio-inizia").click();

    // right after the folders: the AI models download starts by itself
    const models = page.getByTestId("modelli");
    await expect(models).toBeVisible({ timeout: 90_000 });
    await expect(models.getByTestId("modello-battute")).toHaveAttribute("data-stato", "pronto");
    await expect(models.getByTestId("modello-testi")).toHaveAttribute("data-stato", "pronto");
    // no internet on the first attempt: clear message and "Riprova"
    await expect(models.getByTestId("modelli-errore")).toContainText("serve internet", {
      timeout: 30_000,
    });
    await expect(models.getByTestId("modello-separazione")).toHaveAttribute(
      "data-stato",
      "in attesa",
    );
    await models.getByTestId("modelli-riprova").click();
    await expect(models.getByTestId("modelli-avanzamento")).toBeVisible();
    await expect(models.getByTestId("modello-separazione")).toHaveAttribute(
      "data-stato",
      "in corso",
    );
    await page.screenshot({ path: path.join(shots, "22-modelli.png") });
    await expect(models.getByTestId("modelli-pronti")).toBeVisible({ timeout: 60_000 });
    await expect(models.getByTestId("modello-separazione")).toHaveAttribute("data-stato", "pronto");
    expect(fs.statSync(path.join(hub, separation)).size).toBe(54_996_327);
    expect(fs.readdirSync(hub).some((f) => f.endsWith(".part"))).toBe(false);
    await models.getByTestId("modelli-inizia").click();
    await expect(models).toBeHidden();

    await expect(page.getByText("La tua libreria")).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId("song-brano-di-prova")).toBeVisible();
    const settings = JSON.parse(fs.readFileSync(path.join(home, "settings.json"), "utf-8"));
    expect(settings.schema_version).toBe(1);
    expect(settings.folders.library).toBe(proposed);
    expect(settings.folders.work).toBe(work);
    expect(fs.existsSync(path.join(work, "temp"))).toBe(true);
    expect(fs.existsSync(path.join(proposed, "Export"))).toBe(true);
    expect(fs.existsSync(path.join(home, "profilo"))).toBe(true);
    // for the uninstaller: the chosen folders, and the marks on the folders the app owns
    const ini = fs.readFileSync(path.join(home, "cartelle.ini")).toString("utf16le");
    expect(ini).toContain(`work=${work}`);
    expect(fs.existsSync(path.join(work, "temp", ".isola-aux"))).toBe(true);
    expect(fs.existsSync(path.join(work, "modelli", ".isola-aux"))).toBe(true); // had torch\

    // Settings -> Folders: move the library to another folder
    const moved = path.join(base, "Disco esterno", "Isola");
    await page.getByTestId("impostazioni-apri").click();
    const dialog = page.getByTestId("impostazioni");
    await expect(dialog.getByTestId("cartella-library-percorso")).toHaveText(proposed);
    await nextPick(app, moved);
    await dialog.getByTestId("cartella-library-cambia").click();
    await expect(dialog.getByTestId("cartella-library-percorso")).toHaveText(moved);
    await expect(dialog.getByTestId("scelta-libreria")).toContainText("il brano della libreria");
    await dialog.getByTestId("libreria-move").check();
    await expect(dialog.getByTestId("impostazioni-modelli")).toContainText(
      "Tutti i modelli sono scaricati",
    );
    await expect(dialog.getByTestId("modelli-scarica-tutti")).toHaveCount(0);
    await page.screenshot({ path: path.join(shots, "21-impostazioni-cartelle.png") });
    await dialog.getByTestId("cartelle-applica").click();
    // the page reloads once the backend is back on the new folders
    await expect(dialog).toBeHidden({ timeout: 90_000 });
    await expect(page.getByText("La tua libreria")).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId("song-brano-di-prova")).toBeVisible();
    expect(fs.readdirSync(path.join(moved, "brani"))).toHaveLength(1);
    expect(fs.existsSync(path.join(proposed, "brani"))).toBe(false);
    expect(fs.existsSync(path.join(proposed, "Export"))).toBe(true); // not part of the library
    expect(
      JSON.parse(fs.readFileSync(path.join(home, "settings.json"), "utf-8")).folders.library,
    ).toBe(moved);
    expect(fs.readFileSync(path.join(home, "cartelle.ini")).toString("utf16le")).toContain(
      `library=${moved}`,
    );

    // the song still opens and plays from the new place
    await page.getByTestId("song-brano-di-prova").click();
    await expect(page.getByTestId("track-vocals")).toBeVisible();
    await expect(page.getByText("Carico le tracce")).toBeHidden({ timeout: 30_000 });
  } finally {
    await app.close();
  }

  // restart: no wizard, same folders
  ({ app, page } = await launch());
  try {
    await expect(page.getByText("La tua libreria")).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId("primo-avvio")).toHaveCount(0);
    await expect(page.getByTestId("condizioni")).toHaveCount(0);
    await expect(page.getByTestId("song-brano-di-prova")).toBeVisible();
    await expect(page.getByTestId("modelli")).toHaveCount(0);
  } finally {
    await app.close();
    server.close();
  }
});
