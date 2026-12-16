// End-to-end on the PORTABLE package, as a user would get it: the .zip built by
// scripts/build-portable.ps1 is extracted into temp/prova-portable and started with a clean
// environment (no project variables). It imports a short file, so the separation model is
// downloaded on first use (internet needed), then plays and exports.
// Run with:  $env:ISOLA_E2E_PORTABLE='1'; npx playwright test portable
import { _electron as electron, expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = path.join(root, "temp", "e2e-screens");
const PORT = "8797";

function latestZip(): string | null {
  const dist = path.join(root, "dist");
  if (!fs.existsSync(dist)) return null;
  const zips = fs
    .readdirSync(dist)
    .filter((f) => /^Isola-Aux-portable-.*\.zip$/.test(f))
    .map((f) => path.join(dist, f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return zips[0] ?? null;
}

/** The user's environment: nothing from scripts/env.ps1, no Python settings. */
function cleanEnv(): Record<string, string> {
  const keep = [
    "SYSTEMROOT",
    "WINDIR",
    "SYSTEMDRIVE",
    "USERPROFILE",
    "USERNAME",
    "APPDATA",
    "LOCALAPPDATA",
    "PROGRAMDATA",
    "PROGRAMFILES",
    "COMSPEC",
    "PATHEXT",
    "NUMBER_OF_PROCESSORS",
    "PROCESSOR_ARCHITECTURE",
    "OS",
    "HOMEDRIVE",
    "HOMEPATH",
    "PUBLIC",
    "TEMP",
    "TMP",
  ];
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && keep.includes(k.toUpperCase())) env[k] = v;
  }
  env.PATH = `${process.env.SYSTEMROOT}\\System32;${process.env.SYSTEMROOT}`;
  env.ISOLA_PORT = PORT;
  return env;
}

test("portable: first start, model download, import, play, export", async () => {
  test.skip(process.env.ISOLA_E2E_PORTABLE !== "1", "impostare ISOLA_E2E_PORTABLE=1");
  const zip = latestZip();
  test.skip(!zip, "manca lo zip: eseguire scripts/build-portable.ps1");
  test.setTimeout(900_000);

  const where = path.join(root, "temp", "prova-portable");
  fs.rmSync(where, { recursive: true, force: true });
  fs.mkdirSync(where, { recursive: true });
  execFileSync("powershell", [
    "-NoProfile",
    "-Command",
    `Add-Type -AssemblyName System.IO.Compression.FileSystem; ` +
      `[IO.Compression.ZipFile]::ExtractToDirectory('${zip}', '${where}')`,
  ]);
  const appDir = path.join(where, "Isola Aux");
  expect(fs.existsSync(path.join(appDir, "ISOLA-PORTABLE.txt"))).toBe(true);

  // a 20 s stereo file to import
  const song = path.join(where, "Prova portable.wav");
  execFileSync(path.join(root, "tools", "ffmpeg", "bin", "ffmpeg.exe"), [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "sine=f=220:d=20",
    "-f",
    "lavfi",
    "-i",
    "sine=f=330:d=20",
    "-filter_complex",
    "amerge=inputs=2",
    song,
  ]);

  const app = await electron.launch({
    executablePath: path.join(appDir, "Isola Aux.exe"),
    env: cleanEnv(),
  });
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1480, height: 900 }).catch(() => undefined);
    const api = `http://127.0.0.1:${PORT}`;
    await expect
      .poll(async () => (await fetch(`${api}/api/health`).catch(() => null))?.ok ?? false, {
        timeout: 120_000,
      })
      .toBe(true);
    const health = await (await fetch(`${api}/api/health`)).json();
    expect(health.data).toBe(path.join(appDir, "Dati"));

    // first start: the AI models download starts by itself; cancelling it leaves the
    // download to the first use (tested below with the separation model)
    // the terms of use come first; the file is next to the program
    await page.getByTestId("condizioni-accetto").click({ timeout: 60_000 });
    expect(fs.readFileSync(path.join(appDir, "CONDIZIONI-D-USO.txt"), "utf8")).toContain(
      "Uso consentito e responsabilità",
    );
    const models = page.getByTestId("modelli");
    await expect(models).toBeVisible({ timeout: 60_000 });
    await models.getByTestId("modelli-annulla").click();
    await expect(models).toBeHidden();
    await expect(page.getByText("Download annullato")).toBeVisible();

    const r = await fetch(`${api}/api/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: song }),
    });
    expect(r.ok).toBe(true);
    const job = await r.json();
    // the first separation downloads the model and says so
    let sawDownload = false;
    await expect
      .poll(
        async () => {
          const j = await (await fetch(`${api}/api/jobs/${job.id}`)).json();
          if (/Scarico il modello/.test(j.step ?? "")) sawDownload = true;
          if (j.state === "errore") throw new Error(j.error);
          return j.state;
        },
        { timeout: 600_000, intervals: [500] },
      )
      .toBe("completato");
    expect(sawDownload).toBe(true);
    const model = path.join(appDir, "Dati", "modelli", "torch", "hub", "checkpoints");
    expect(fs.readdirSync(model)).toContain("5c90dfd2-34c22ccb.th");

    // open the song and play it
    const card = page.locator('[data-testid^="song-"]').first();
    await card.click({ timeout: 60_000 });
    await expect(page.getByText("Carico le tracce")).toBeHidden({ timeout: 60_000 });
    await page.getByTestId("play").click();
    await page.waitForTimeout(1500);
    await page.getByTestId("play").click();
    await page.screenshot({ path: path.join(shots, "20-portable.png") });

    // export: proposed folder is Export next to the program
    await page.keyboard.press("e");
    const dialog = page.getByTestId("export");
    await expect(dialog.getByTestId("export-cartella")).toHaveText(path.join(appDir, "Export"));
    await dialog.getByTestId("export-modo").getByText("Mix").click();
    await dialog.getByTestId("export-formato").getByText("MP3").click();
    await dialog.getByTestId("export-avvia").click();
    await expect(page.getByTestId("export-job").last()).toHaveAttribute(
      "data-state",
      "completato",
      { timeout: 120_000 },
    );
    expect(fs.readdirSync(path.join(appDir, "Export")).some((f) => f.endsWith(".mp3"))).toBe(true);

    // everything the app wrote is in the program folder
    expect(fs.readdirSync(appDir).sort()).toEqual(
      expect.arrayContaining(["Dati", "Export", "ISOLA-PORTABLE.txt", "resources"]),
    );
    for (const sub of ["brani", "app", "log", "temp"]) {
      expect(fs.existsSync(path.join(appDir, "Dati", sub))).toBe(true);
    }
  } finally {
    await app.close();
  }
});
