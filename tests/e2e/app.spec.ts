// End-to-end: the real Electron app with its own backend, on a fake song.
// Run with: npm run test:e2e   (long test: $env:ISOLA_E2E_LUNGO='1')
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = path.join(root, "temp", "e2e-screens");
const python = path.join(root, ".venv", "Scripts", "python.exe");

function makeSong(dataDir: string, seconds: number): void {
  fs.rmSync(dataDir, { recursive: true, force: true });
  execFileSync(python, [
    path.join(root, "tests", "fixtures", "brano_finto.py"),
    dataDir,
    "--secondi",
    String(seconds),
  ]);
}

async function launch(dataDir: string): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [root],
    env: {
      ...process.env,
      ISOLA_ROOT: root,
      ISOLA_DATA_DIR: dataDir,
      ISOLA_PORT: "8799",
    },
  });
  const page = await app.firstWindow();
  page.on("console", (m) => {
    if (m.type() === "error") console.log("[console]", m.text());
  });
  await page.setViewportSize({ width: 1480, height: 900 }).catch(() => undefined);
  return { app, page };
}

const position = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __isolaEngine: { position(): number } }).__isolaEngine.position(),
  );

interface Probe {
  rms: number;
  nonFinite: boolean;
  engineLevel: number;
}
type EngineHandle = {
  probe(): Probe;
  simulateCrash(): void;
  simulateSilentOutput(): void;
};
const engineCall = <T>(page: Page, fn: (e: EngineHandle) => T) =>
  page.evaluate((src) => {
    const e = (window as unknown as { __isolaEngine: EngineHandle }).__isolaEngine;
    return (new Function("e", `return (${src})(e)`) as (e: EngineHandle) => T)(e);
  }, fn.toString());
/** RMS of what actually leaves the engine (after the stretch), 0 if not finite. */
const outputRms = async (page: Page) => {
  const p = await engineCall(page, (e) => e.probe());
  return p.nonFinite ? 0 : p.rms;
};

test.beforeAll(() => fs.mkdirSync(shots, { recursive: true }));

test("open a song, play, mix, recover from an engine crash", async () => {
  const data = path.join(root, "temp", "e2e-data");
  makeSong(data, 20);
  const { app, page } = await launch(data);
  try {
    await expect(page.getByText("La tua libreria")).toBeVisible({ timeout: 90_000 });
    // the link field exists only with the link extension
    let withLink = false;
    await expect(page.getByTestId("url-input")).toHaveCount(withLink ? 1 : 0);
    await page.screenshot({ path: path.join(shots, "1-home.png") });

    await page.getByTestId("song-brano-di-prova").click();
    await expect(page.getByTestId("track-vocals")).toBeVisible();
    await expect(page.getByText("Carico le tracce")).toBeHidden({ timeout: 30_000 });
    await expect(page.getByTestId("track-other")).toContainText("vuota");

    await page.getByTestId("play").click();
    await page.waitForTimeout(2500);
    const p1 = await position(page);
    expect(p1).toBeGreaterThan(1.2);
    expect(await outputRms(page), "nessun suono in uscita").toBeGreaterThan(1e-4);
    await page.getByTitle("Solo Batteria (S)").click();
    await page.getByTitle("Silenzia Voce (M)").click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(shots, "2-editor-play.png") });

    // engine crash -> automatic rebuild, playback continues near the same point
    await engineCall(page, (e) => e.simulateCrash());
    await expect(page.getByText("Audio ripristinato")).toBeVisible({ timeout: 20_000 });
    const p2 = await position(page);
    await page.waitForTimeout(1500);
    const p3 = await position(page);
    expect(p3).toBeGreaterThan(p2 + 0.8);
    expect(p2).toBeGreaterThan(p1 - 0.5);
    await expect.poll(() => outputRms(page), { timeout: 5_000 }).toBeGreaterThan(1e-4);

    // output goes silent while the engine plays -> the watchdog rebuilds the audio
    await engineCall(page, (e) => e.simulateSilentOutput());
    await expect.poll(() => outputRms(page), { timeout: 3_000 }).toBeLessThan(1e-5);
    await expect
      .poll(() => outputRms(page), { timeout: 15_000, message: "il guardiano non ha ripristinato" })
      .toBeGreaterThan(1e-4);

    // manual "restart audio" button: new AudioContext, playback goes on with sound
    const before = await position(page);
    await page.getByTitle("Non senti nulla? Riavvia l'audio").click();
    await expect.poll(() => position(page), { timeout: 20_000 }).toBeGreaterThan(before + 1);
    await expect.poll(() => outputRms(page), { timeout: 5_000 }).toBeGreaterThan(1e-4);

    // seek by clicking on the timeline, then pause
    await page.keyboard.press("Space");
    const box = (await page.locator("canvas").nth(1).boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.5, box.y + 60);
    await page.waitForTimeout(300);
    const p4 = await position(page);
    expect(Math.abs(p4 - 10)).toBeLessThan(1.5);
    await page.screenshot({ path: path.join(shots, "3-editor-pausa.png") });
  } finally {
    await app.close();
  }
});

test("tempo, key and loop A-B", async () => {
  const data = path.join(root, "temp", "e2e-data-f3");
  makeSong(data, 20);
  const { app, page } = await launch(data);
  try {
    await page.getByTestId("song-brano-di-prova").click({ timeout: 90_000 });
    await expect(page.getByText("Carico le tracce")).toBeHidden({ timeout: 30_000 });

    // tempo 50%: the song advances at half speed, with sound
    await page.getByTestId("tempo-pill").click();
    await expect(page.getByTestId("tempo-panel")).toBeVisible();
    await page.getByTestId("tempo-panel").getByRole("button", { name: "50%" }).click();
    // the value reads in BPM once the beat analysis is ready: check the percentage
    await expect(page.getByTestId("tempo-percent")).toContainText("50%");
    await page.getByRole("button", { name: "Tonalità: più" }).click();
    await page.getByRole("button", { name: "Tonalità: più" }).click();
    await expect(page.getByTestId("pitch-value")).toHaveText("+2 semitoni");
    await page.getByTestId("tempo-panel").getByRole("button", { name: "432 Hz" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("tempo-panel")).toBeHidden();

    await page.getByTestId("play").click();
    await page.waitForTimeout(1000);
    const a = await position(page);
    await page.waitForTimeout(2000);
    const b = await position(page);
    expect(b - a).toBeGreaterThan(0.75);
    expect(b - a).toBeLessThan(1.25);
    await expect.poll(() => outputRms(page), { timeout: 5_000 }).toBeGreaterThan(1e-4);
    await page.screenshot({ path: path.join(shots, "4-tempo.png") });

    // back to the original
    await page.getByTestId("tempo-pill").click();
    await page.getByRole("button", { name: "Originale" }).click();
    await expect(page.getByTestId("tempo-percent")).toContainText("100%");
    await expect(page.getByTestId("pitch-value")).toHaveText("Originale");
    await page.keyboard.press("Escape");

    // loop A-B: drag on the ruler from 25% to 45% of the song (5 s -> 9 s)
    const tl = (await page.getByTestId("timeline").boundingBox())!;
    await page.mouse.move(tl.x + tl.width * 0.25, tl.y + 15);
    await page.mouse.down();
    await page.mouse.move(tl.x + tl.width * 0.35, tl.y + 15, { steps: 5 });
    await page.mouse.move(tl.x + tl.width * 0.45, tl.y + 15, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByTestId("loop-region")).toBeVisible();
    await expect(page.getByTestId("loop")).toHaveAttribute("aria-pressed", "true");
    // the playhead jumps to A and keeps repeating A-B
    for (let k = 0; k < 6; k++) {
      await page.waitForTimeout(1000);
      const p = await position(page);
      expect(p).toBeGreaterThan(4.6);
      expect(p).toBeLessThan(9.4);
    }
    await expect.poll(() => outputRms(page), { timeout: 5_000 }).toBeGreaterThan(1e-4);
    await page.screenshot({ path: path.join(shots, "5-loop.png") });

    // L switches the repeat off: playback goes past B
    await page.keyboard.press("l");
    await expect(page.getByTestId("loop")).toHaveAttribute("aria-pressed", "false");
    await expect.poll(() => position(page), { timeout: 8_000 }).toBeGreaterThan(9.6);
    // double click on the ruler removes the region
    await page.mouse.dblclick(tl.x + tl.width * 0.35, tl.y + 15);
    await expect(page.getByTestId("loop-region")).toBeHidden();
  } finally {
    await app.close();
  }
});

test("plays a 5-minute song continuously to the end", async () => {
  test.skip(process.env.ISOLA_E2E_LUNGO !== "1", "test lungo: impostare ISOLA_E2E_LUNGO=1");
  test.setTimeout(9 * 60_000);
  const data = path.join(root, "temp", "e2e-data-lungo");
  makeSong(data, 300);
  const { app, page } = await launch(data);
  try {
    await page.getByTestId("song-brano-di-prova").click({ timeout: 90_000 });
    await expect(page.getByText("Carico le tracce")).toBeHidden({ timeout: 60_000 });
    await page.getByTestId("play").click();
    let last = 0;
    for (let s = 0; s < 290; s += 10) {
      await page.waitForTimeout(10_000);
      const p = await position(page);
      expect(p, `riproduzione ferma a ${last.toFixed(1)} s`).toBeGreaterThan(last + 8);
      expect(await outputRms(page), `audio muto a ${p.toFixed(1)} s`).toBeGreaterThan(1e-4);
      last = p;
    }
    await expect(page.getByLabel("Riproduci")).toBeVisible({ timeout: 30_000 });
    expect(await position(page)).toBeGreaterThan(299);
  } finally {
    await app.close();
  }
});

test("beats, bars and metronome", async () => {
  test.setTimeout(240_000); // the first run also loads the beat model
  const data = path.join(root, "temp", "e2e-data-f4");
  makeSong(data, 20); // 120 BPM, 4/4, no analysis yet
  const { app, page } = await launch(data);
  try {
    await page.getByTestId("song-brano-di-prova").click({ timeout: 90_000 });
    await expect(page.getByText("Carico le tracce")).toBeHidden({ timeout: 30_000 });

    // nothing is analysed until the user asks: the metronome points to the button
    await expect(page.getByTestId("analyze-song")).toHaveText("Analizza il brano");
    await expect(page.getByTestId("track-click")).toContainText("non pronto");
    await page.getByTestId("metronome").click();
    await expect(page.getByText(/premi «Analizza il brano»/)).toBeVisible();
    // beats and chords on request (beat_this + lv-chordia in the backend)
    await page.getByTestId("analyze-song").click();
    await expect(page.getByTestId("bar-position")).toBeVisible({ timeout: 120_000 });
    await expect(page.getByTestId("bar-position")).toContainText(/di 10$/);
    await expect(page.getByTestId("tempo-pill")).toContainText("120 bpm");

    // metronome alone (solo): it must be heard while playing
    await page.getByTestId("metronome").click();
    await expect(page.getByTestId("metronome")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("track-click").getByRole("button", { name: "S" }).click();
    await page.getByTestId("play").click();
    await expect.poll(() => outputRms(page), { timeout: 5_000 }).toBeGreaterThan(1e-4);
    await page.waitForTimeout(2200);
    await expect(page.getByTestId("bar-position")).toContainText(/Battuta [12]\./);
    await page.screenshot({ path: path.join(shots, "6-metronomo.png") });

    // M switches it off: silence (the metronome was the only soloed track)
    await page.keyboard.press("m");
    await expect(page.getByTestId("metronome")).toHaveAttribute("aria-pressed", "false");
    await expect.poll(() => outputRms(page), { timeout: 5_000 }).toBeLessThan(1e-5);
    await page.getByTestId("track-click").getByRole("button", { name: "S" }).click();
    await page.getByTestId("play").click(); // pause

    // count-in: one bar (4 x 0.5 s) of clicks, the song holds, then starts
    await page.getByTestId("metronome-menu").click();
    await expect(page.getByTestId("metronome-panel")).toBeVisible();
    await expect(page.getByTestId("metronome-info")).toContainText("120 bpm");
    await page.getByTestId("metronome-countin").click();
    await page.screenshot({ path: path.join(shots, "7-pannello-metronomo.png") });
    // on-demand re-analysis: runs again in the backend, the bars come back the same
    await page.getByTestId("metronome-reanalyze").click();
    await expect(page.getByText(/Battute pronte \(120 bpm\)/)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("metronome-reanalyze")).toBeEnabled();
    await expect(page.getByTestId("metronome-info")).toContainText("120 bpm");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Home");
    await page.waitForTimeout(300);
    await page.getByTestId("play").click();
    await page.waitForTimeout(1200);
    expect(await position(page)).toBeLessThan(0.15);
    await expect.poll(() => position(page), { timeout: 5_000 }).toBeGreaterThan(1);
  } finally {
    await app.close();
  }
});

test("chords, key and transposition", async () => {
  test.setTimeout(240_000);
  const data = path.join(root, "temp", "e2e-data-f5");
  makeSong(data, 20); // C G Am F, one chord per bar, key C
  const { app, page } = await launch(data);
  const chordNames = () => page.locator("[data-testid=chord-tile] [data-chord]").allTextContents();
  try {
    await page.getByTestId("song-brano-di-prova").click({ timeout: 90_000 });
    await expect(page.getByText("Carico le tracce")).toBeHidden({ timeout: 30_000 });

    // the analysis on request finds beats, chords and key
    await page.getByTestId("analyze-song").click();
    await expect(page.getByTestId("key-pill")).toHaveText("C", { timeout: 120_000 });
    await expect(page.getByTestId("tempo-pill")).toContainText(/120 bpm\s*\/\s*C/);
    expect((await chordNames()).join(" ")).toContain("C G Am F C G Am F");

    // chords panel (key C): the chord now and the next ones, following the playhead
    await page.keyboard.press("c");
    await expect(page.getByTestId("chords-panel")).toBeVisible();
    await expect(page.getByTestId("chord-now")).toHaveText("C");
    await expect(page.getByTestId("chords-next")).toContainText("G");
    await expect(page.getByTestId("chords-key")).toContainText("Tonalità C");
    await expect(page.getByTestId("chords-source")).toHaveText("riconoscimento completo");
    // guitar diagram of the chord now, and of the next ones
    await expect(
      page.getByTestId("chords-panel").getByTestId("chord-diagram").first(),
    ).toBeVisible();
    await expect(page.getByTestId("next-diagram").first()).toBeVisible();
    await page.getByTestId("play").click();
    await expect(page.getByTestId("chord-now")).toHaveText("G", { timeout: 5_000 });
    await page.getByTestId("play").click();
    await page.screenshot({ path: path.join(shots, "8-accordi.png") });

    // +2 semitones: key D, chords D A Bm G, in the pill, the strip and the panel
    await page.getByTestId("tempo-pill").click();
    await page.getByRole("button", { name: "Tonalità: più" }).click();
    await page.getByRole("button", { name: "Tonalità: più" }).click();
    await expect(page.getByTestId("key-change")).toHaveText("C → D");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("key-pill")).toHaveText("D+2");
    expect((await chordNames()).join(" ")).toContain("D A Bm G D A Bm G");
    await expect(page.getByTestId("chord-now")).toHaveText("A");
    await expect(page.getByTestId("chords-key")).toContainText("Tonalità D (originale C)");

    // a tile takes the playhead to its bar
    await page.getByTestId("chord-tile").nth(2).click();
    await expect.poll(() => position(page), { timeout: 3_000 }).toBeGreaterThan(3.9);
    await expect(page.getByTestId("chord-now")).toHaveText("Bm");
    await page.screenshot({ path: path.join(shots, "9-accordi-trasposti.png") });

    // manual correction, in the shifted key: second bar A -> E7, then back
    await page.getByTestId("chord-tile").nth(1).dblclick();
    await expect(page.getByTestId("chord-editor")).toBeVisible();
    await page.getByTestId("editor-root-E").click();
    await expect(page.getByTestId("editor-root-E")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("editor-root-A")).toHaveAttribute("aria-pressed", "false");
    await page.getByTestId("editor-quality").selectOption("7");
    await expect(page.getByTestId("editor-preview")).toHaveText("E7");
    await page.screenshot({ path: path.join(shots, "10-correggi-accordo.png") });
    await page.getByTestId("editor-apply").click();
    await expect(page.getByTestId("chord-editor")).toBeHidden();
    await expect.poll(async () => (await chordNames()).slice(0, 4).join(" ")).toBe("D E7 Bm G");
    await expect(page.getByTestId("chords-source")).toContainText("corretti a mano");
    await page.getByTestId("chords-restore").click();
    await expect.poll(async () => (await chordNames()).slice(0, 4).join(" ")).toBe("D A Bm G");
    await expect(page.getByTestId("chords-source")).toHaveText("riconoscimento completo");

    // chords pasted from a song sheet, aligned to the song
    await page.getByTestId("chords-paste").click();
    const sheet = ["C            G", "Una riga di testo", "Am           F", "Un'altra riga"];
    await page.getByTestId("chord-import-text").fill(sheet.join("\n"));
    await expect(page.getByTestId("chord-import-found")).toContainText("4 accordi trovati");
    await page.screenshot({ path: path.join(shots, "11-incolla-accordi.png") });
    await page.getByTestId("chord-import-align").click();
    await expect(page.getByTestId("chords-source")).toHaveText("dal testo incollato", {
      timeout: 60_000,
    });
    expect((await chordNames()).join(" ")).toContain("D A Bm G D A Bm G");
    await expect(page.getByTestId("chords-restore")).toHaveText("Torna ai riconosciuti");

    // a sheet written half a step above the audio (guitar tuned down) is moved to fit
    await page.getByTestId("chords-paste").click();
    await page.getByTestId("chord-import-text").fill("C#  G#  A#m  F#\nla la la");
    await expect(page.getByTestId("chord-import-found")).toContainText("4 accordi trovati");
    await page.getByTestId("chord-import-align").click();
    await expect(page.getByTestId("chords-source")).toContainText("mezzo tono sopra", {
      timeout: 60_000,
    });
    expect((await chordNames()).join(" ")).toContain("D A Bm G D A Bm G");
    await expect(page.getByText(/metti \+1 semitoni nel pannello Tempo/)).toBeVisible();

    // and the recognised chords come back
    await page.getByTestId("chords-restore").click();
    await expect(page.getByTestId("chords-source")).toHaveText("riconoscimento completo");
  } finally {
    await app.close();
  }
});

test("lyrics: pasted LRC, following the song, earlier/later, title and artist", async () => {
  test.setTimeout(120_000);
  const data = path.join(root, "temp", "e2e-data-f6");
  makeSong(data, 20);
  const { app, page } = await launch(data);
  try {
    await page.getByTestId("song-brano-di-prova").click({ timeout: 90_000 });
    await expect(page.getByText("Carico le tracce")).toBeHidden({ timeout: 30_000 });

    // the "Testi | Accordi" bar; T opens the lyrics panel, nothing searched yet
    await expect(page.getByTestId("lyrics-button")).toBeVisible();
    await page.keyboard.press("t");
    await expect(page.getByTestId("lyrics-panel")).toBeVisible();
    await expect(page.getByTestId("lyrics-panel")).toContainText("non è ancora stato cercato");

    // title and artist come from the song and can be corrected (saved on search)
    await expect(page.getByTestId("lyrics-title")).toHaveValue("Brano di prova");

    // pasted LRC: used with its own times
    await page.getByTestId("lyrics-paste").click();
    const lrc = [
      "[00:00.50] Prima riga del brano",
      "[00:03.00] Seconda riga",
      "[00:06.00] Terza riga",
      "[00:09.00] Quarta riga",
    ];
    await page.getByTestId("lyrics-import-text").fill(lrc.join("\n"));
    await expect(page.getByTestId("lyrics-import-kind")).toContainText("LRC");
    await page.getByTestId("lyrics-import-apply").click();
    await expect(page.getByTestId("lyrics-source")).toHaveText("file LRC incollato", {
      timeout: 30_000,
    });
    await expect(page.getByTestId("lyrics-line")).toHaveCount(4);

    // the line being sung follows the playhead
    const current = page.locator("[data-testid=lyrics-line][data-current=true]");
    await expect(current).toHaveCount(0); // 0 s: the first line starts at 0.5 s
    await page.getByTestId("play").click();
    await expect(current).toHaveText("Prima riga del brano", { timeout: 3_000 });
    await expect(current).toHaveText("Seconda riga", { timeout: 5_000 });
    await page.getByTestId("play").click();
    await page.screenshot({ path: path.join(shots, "12-testi.png") });

    // a click on a line takes the playhead there
    await page.getByTestId("lyrics-line").nth(2).click();
    await expect.poll(() => position(page), { timeout: 3_000 }).toBeGreaterThan(5.9);
    await expect(current).toHaveText("Terza riga");

    // text later by 1 s: at 6.0 s the third line has not started yet
    for (let k = 0; k < 4; k++) await page.getByTestId("lyrics-later").click();
    await expect(page.getByTestId("lyrics-offset")).toHaveText("+1,00 s");
    await expect(current).toHaveText("Seconda riga");
    // saved: still there after reopening the song
    await page.waitForTimeout(800);
    await page.keyboard.press("t");
    await page.getByTestId("chords-button").click();
    await expect(page.getByTestId("chords-panel")).toBeVisible();
    await expect(page.getByTestId("lyrics-panel")).toBeHidden(); // one panel at a time
  } finally {
    await app.close();
  }
  // reopen: the offset was saved in the song
  const again = await launch(data);
  try {
    await again.page.getByTestId("song-brano-di-prova").click({ timeout: 90_000 });
    await expect(again.page.getByText("Carico le tracce")).toBeHidden({ timeout: 30_000 });
    await again.page.keyboard.press("t");
    await expect(again.page.getByTestId("lyrics-offset")).toHaveText("+1,00 s");
  } finally {
    await again.app.close();
  }
});

test("library: playlists, search, mixer per song, regenerate, delete", async () => {
  test.setTimeout(180_000);
  const data = path.join(root, "temp", "e2e-data-f7");
  makeSong(data, 10);
  execFileSync(python, [
    path.join(root, "tests", "fixtures", "brano_finto.py"),
    data,
    "--secondi",
    "8",
    "--id",
    "secondo-brano",
    "--titolo",
    "Canzone per la ricerca",
  ]);
  const first = "song-brano-di-prova";
  const second = "song-secondo-brano";
  let { app, page } = await launch(data);
  try {
    await expect(page.getByTestId(first)).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId(second)).toBeVisible();

    // search by title or artist
    await page.getByTestId("cerca").fill("ricerca");
    await expect(page.getByTestId(first)).toBeHidden();
    await expect(page.getByTestId(second)).toBeVisible();
    await page.getByTestId("cerca").fill("");

    // new songs are in no playlist; a new playlist from the bar
    await expect(page.getByTestId("vista-senza")).toContainText("2");
    await page.getByTestId("nuova-playlist").click();
    await page.getByTestId("nome-playlist").fill("Da studiare");
    await page.getByTestId("nome-playlist").press("Enter");
    await expect(page.getByTestId("playlist-Da studiare")).toContainText("0");

    // a song in two playlists: from its menu, the second one created there
    await page.getByTestId("menu-brano-di-prova").click();
    await page.getByTestId("in-playlist-Da studiare").click();
    await expect(page.getByTestId("playlist-Da studiare")).toContainText("1");
    await page.getByText("Nuova playlist…").click();
    await page.getByTestId("nome-playlist").fill("Grunge");
    await page.getByTestId("nome-playlist").press("Enter");
    await expect(page.getByTestId("playlist-Grunge")).toContainText("1");
    await expect(page.getByTestId("vista-senza")).toContainText("1");

    // views: a playlist, the songs in none
    await page.getByTestId("playlist-Da studiare").click();
    await expect(page.getByTestId(first)).toBeVisible();
    await expect(page.getByTestId(second)).toBeHidden();
    await page.getByTestId("vista-senza").click();
    await expect(page.getByTestId(first)).toBeHidden();
    await expect(page.getByTestId(second)).toBeVisible();
    await page.screenshot({ path: path.join(shots, "13-libreria-playlist.png") });

    // deleting a playlist keeps its songs
    await page.getByTestId("playlist-Grunge").click();
    await page.getByTestId("elimina-playlist").click();
    await page.getByTestId("conferma-elimina-playlist").getByText("Elimina la playlist").click();
    await expect(page.getByTestId("playlist-Grunge")).toBeHidden();
    await expect(page.getByTestId(first)).toBeVisible(); // back to "Tutti i brani"

    // the mixer is saved with the song
    await page.getByTestId(first).click();
    await expect(page.getByText("Carico le tracce")).toBeHidden({ timeout: 30_000 });
    await page.getByTitle("Silenzia Voce (M)").click();
    await page.waitForTimeout(1200);
  } finally {
    await app.close();
  }

  ({ app, page } = await launch(data));
  try {
    // playlists and mixer are still there after a restart
    await expect(page.getByTestId("playlist-Da studiare")).toContainText("1", {
      timeout: 90_000,
    });
    await page.getByTestId(first).click();
    await expect(page.getByText("Carico le tracce")).toBeHidden({ timeout: 30_000 });
    await expect(page.getByTitle("Silenzia Voce (M)")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTitle("Silenzia Batteria (M)")).toHaveAttribute("aria-pressed", "false");

    // regenerate the other song, then cancel: it stays as it was
    await page.getByRole("button", { name: "Libreria" }).click();
    await page.getByTestId("menu-secondo-brano").click();
    await page.getByTestId("azione-rigenera").click();
    await page.getByTestId("rigenera-brano").getByRole("button", { name: "Rigenera" }).click();
    await expect(page.getByTestId(second)).toContainText("In rigenerazione");
    await expect(page.getByTestId(second)).toBeDisabled();
    await expect(page.getByText("Rigenerazione: Canzone per la ricerca")).toBeVisible();
    await page.getByTitle("Annulla").click();
    await expect(page.getByTestId(second)).toContainText("Pronto", { timeout: 30_000 });
    expect(fs.existsSync(path.join(data, "brani", "secondo-brano", "stems", "vocals.flac"))).toBe(
      true,
    );

    // delete the open song from its tab menu: back home, folder gone, out of the playlist
    await page.getByTestId("song-tab").click();
    await page.getByTestId("song-tab").getByTestId("menu-brano-di-prova").click();
    await page.getByTestId("azione-elimina").click();
    await page.getByTestId("elimina-brano").getByRole("button", { name: "Elimina" }).click();
    await expect(page.getByText("«Brano di prova» eliminato")).toBeVisible();
    await expect(page.getByTestId("song-tab")).toBeHidden();
    await expect(page.getByTestId(first)).toBeHidden();
    await expect(page.getByTestId("playlist-Da studiare")).toContainText("0");
    expect(fs.existsSync(path.join(data, "brani", "brano-di-prova"))).toBe(false);
    await page.screenshot({ path: path.join(shots, "14-libreria-dopo-elimina.png") });
  } finally {
    await app.close();
  }
});

test("playlist playback: palco, next song prepared, muted track, lyrics, chords, key", async () => {
  test.setTimeout(180_000);
  const data = path.join(root, "temp", "e2e-data-f8");
  makeSong(data, 8);
  const fixture = path.join(root, "tests", "fixtures", "brano_finto.py");
  for (const [id, title] of [
    ["secondo-brano", "Secondo brano"],
    ["terzo-brano", "Terzo brano"],
  ])
    execFileSync(python, [fixture, data, "--secondi", "6", "--id", id, "--titolo", title]);
  const brani = path.join(data, "brani");
  const analysis = (extra: object) =>
    JSON.stringify({
      schema_version: 1,
      models: {},
      updated: "2026-12-10T00:00:00+00:00",
      ...extra,
    });
  // first song: chords only; second song: lyrics only
  const chord = (start: number, root: number, label: string) => ({
    start,
    end: start + 2,
    root,
    quality: "maj",
    label,
  });
  fs.writeFileSync(
    path.join(brani, "brano-di-prova", "analysis.json"),
    analysis({
      chords: {
        segments: [chord(0, 0, "C"), chord(2, 7, "G"), chord(4, 9, "A"), chord(6, 5, "F")],
        method: "librosa",
        algorithm: 2,
        edited: false,
      },
    }),
  );
  fs.writeFileSync(
    path.join(brani, "secondo-brano", "analysis.json"),
    analysis({
      lyrics: {
        lines: [
          { start: 0.2, end: 3, text: "Prima riga cantata" },
          { start: 3, end: 6, text: "Seconda riga cantata" },
        ],
        source: "lrc",
        offset: 0,
        algorithm: 1,
      },
    }),
  );
  fs.writeFileSync(
    path.join(data, "libreria.json"),
    JSON.stringify({
      schema_version: 1,
      playlists: [
        {
          id: "pl-live",
          name: "Live",
          created: "2026-12-10T00:00:00+00:00",
          songs: ["brano-di-prova", "secondo-brano", "terzo-brano"],
        },
      ],
    }),
  );

  const { app, page } = await launch(data);
  try {
    await page.getByTestId("playlist-Live").click({ timeout: 90_000 });
    await page.getByTestId("riproduci-playlist").click();
    const dialog = page.getByTestId("riproduci-playlist");
    await dialog.getByTestId("silenzia-vocals").click();
    await expect(dialog.getByTestId("silenzia-vocals")).toHaveAttribute("aria-pressed", "true");
    await dialog.getByTestId("riproduci-avvia").click();

    // the palco: first song playing, its chords in large type, the queue
    const title = page.getByTestId("palco-titolo");
    await expect(title).toHaveText("Brano di prova", { timeout: 20_000 });
    await expect(page.getByTestId("coda-brano")).toHaveCount(3);
    await expect(page.getByTestId("palco-accordi")).toBeVisible();
    await expect(page.getByTestId("palco-accordo")).toHaveText(/C|G/, { timeout: 5_000 });
    await expect.poll(() => position(page), { timeout: 5_000 }).toBeGreaterThan(0.5);
    expect(await outputRms(page), "nessun suono in uscita").toBeGreaterThan(1e-4);
    // songs shorter than 20 s: the next one is prepared at once
    await expect(page.getByTestId("palco-prossimo")).toContainText("Secondo brano");
    await expect(page.getByTestId("palco-prossimo")).toContainText("pronto", { timeout: 10_000 });
    // the voice is muted for the whole playlist (and was not loaded)
    await page.getByTestId("palco-mixer-button").click();
    await expect(page.getByTestId("palco-mute-vocals")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("palco-mixer-button").click();
    await page.screenshot({ path: path.join(shots, "15-palco-accordi.png") });

    // end of the first song: the second starts by itself without waiting
    await expect(title).toHaveText("Secondo brano", { timeout: 15_000 });
    const t0 = Date.now();
    await expect.poll(() => position(page), { timeout: 3_000 }).toBeGreaterThan(0.3);
    expect(Date.now() - t0, "pausa troppo lunga tra i brani").toBeLessThan(2_000);
    await expect(page.getByTestId("palco-testo")).toBeVisible();
    await expect(page.locator("[data-testid=lyrics-line][data-current=true]")).toHaveText(
      /riga cantata/,
      { timeout: 5_000 },
    );
    await page.getByTestId("palco-mixer-button").click();
    await expect(page.getByTestId("palco-mute-vocals")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("palco-mixer-button").click();
    await page.screenshot({ path: path.join(shots, "16-palco-testo.png") });

    // key change for the whole playlist, then "next" by hand
    await page.getByLabel("Alza di un semitono").click();
    await expect(page.getByTestId("palco-tonalita")).toContainText("+1");
    await page.getByTitle("Brano successivo").click();
    await expect(title).toHaveText("Terzo brano", { timeout: 10_000 });
    await expect(page.getByTestId("palco-tonalita")).toContainText("+1");
    await expect(page.getByText("Nessun testo o accordo per questo brano")).toBeVisible();

    // repeat off: the playlist ends after the last song
    await expect(page.getByText("Fine della playlist")).toBeVisible({ timeout: 15_000 });

    // exit: back to the library; the settings stay with the playlist, not in the songs
    await page.getByTestId("palco-esci").click();
    await expect(page.getByTestId("palco")).toBeHidden();
    await expect(page.getByTestId("riproduci-playlist")).toBeVisible();
    await expect
      .poll(() => {
        const lib = JSON.parse(fs.readFileSync(path.join(data, "libreria.json"), "utf-8"));
        const p = lib.playlists[0].player;
        return p ? `${p.mixer.tracks.vocals.muted}/${p.semitones}` : "";
      })
      .toBe("true/1");
    expect(fs.existsSync(path.join(brani, "brano-di-prova", "project.json"))).toBe(false);
  } finally {
    await app.close();
  }
});

test("export: mix as heard, single tracks, chord PDF, playlist with double confirmation", async () => {
  test.setTimeout(180_000);
  const data = path.join(root, "temp", "e2e-data-f9");
  makeSong(data, 8); // 120 BPM, C G Am F
  const fixture = path.join(root, "tests", "fixtures", "brano_finto.py");
  execFileSync(python, [
    fixture,
    data,
    "--secondi",
    "4",
    "--id",
    "secondo-brano",
    "--titolo",
    "Secondo brano",
  ]);
  const beats = Array.from({ length: 16 }, (_, i) => i * 0.5);
  const chord = (start: number, root: number) => ({ start, end: start + 2, root, quality: "maj" });
  fs.writeFileSync(
    path.join(data, "brani", "brano-di-prova", "analysis.json"),
    JSON.stringify({
      schema_version: 1,
      models: {},
      updated: "2026-12-10T00:00:00+00:00",
      beats: {
        times: beats,
        downbeats: beats.filter((_, i) => i % 4 === 0),
        bpm: 120,
        beats_per_bar: 4,
      },
      chords: {
        segments: [chord(0, 0), chord(2, 7), chord(4, 9), chord(6, 5)],
        method: "librosa",
        algorithm: 2,
        edited: false,
      },
      key: { tonic: 0, mode: "major", label: "C", confidence: 1, a4_hz: 440, tuning_cents: 0 },
    }),
  );
  fs.writeFileSync(
    path.join(data, "libreria.json"),
    JSON.stringify({
      schema_version: 1,
      playlists: [
        {
          id: "pl-studio",
          name: "Studio",
          created: "2026-12-10T00:00:00+00:00",
          songs: ["brano-di-prova", "secondo-brano"],
        },
      ],
    }),
  );
  const out = path.join(data, "export");
  const wavSeconds = (file: string) => (fs.statSync(file).size - 44) / (44100 * 2 * 2);
  const lastJob = () => page.getByTestId("export-job").last();

  const { app, page } = await launch(data);
  try {
    await page.getByTestId("song-brano-di-prova").click({ timeout: 90_000 });
    await expect(page.getByText("Carico le tracce")).toBeHidden({ timeout: 30_000 });
    await page.getByTitle("Silenzia Voce (M)").click();

    // mix: WAV with the metronome and the count-in (one bar = 2 s before the song)
    await page.keyboard.press("e");
    const dialog = page.getByTestId("export");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("export-cartella")).toHaveText(out);
    await dialog.getByTestId("export-formato").getByText("WAV").click();
    await dialog.getByTestId("export-metronomo").click();
    await dialog.getByTestId("export-countin").click();
    await page.screenshot({ path: path.join(shots, "17-export.png") });
    await dialog.getByTestId("export-avvia").click();
    await expect(lastJob()).toHaveAttribute("data-state", "completato", { timeout: 60_000 });
    await expect(lastJob().getByTestId("export-apri")).toBeVisible();
    const mix = path.join(out, "Isola Aux - Brano di prova.wav");
    expect(wavSeconds(mix)).toBeCloseTo(10, 1);

    // single tracks: muted voice and empty "other" are left out, the metronome has its own file
    await page.getByTestId("apri-export").click();
    await dialog.getByTestId("export-modo").getByText("Tracce").click();
    await dialog.getByTestId("export-avvia").click();
    await expect(page.getByTestId("export-job").filter({ hasText: "Fatto" })).toHaveCount(2, {
      timeout: 60_000,
    });
    const tracks = path.join(out, "Isola Aux - Brano di prova");
    expect(fs.readdirSync(tracks).sort()).toEqual([
      "Basso.wav",
      "Batteria.wav",
      "Chitarra.wav",
      "Metronomo.wav",
    ]);

    // chord grid: PDF with the chords bar by bar
    await page.keyboard.press("e");
    await dialog.getByTestId("export-modo").getByText("Griglia degli accordi").click();
    await dialog.getByTestId("export-avvia").click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    const pdf = path.join(out, "Isola Aux - Brano di prova - accordi.pdf");
    await expect.poll(() => fs.existsSync(pdf)).toBe(true);
    expect(fs.readFileSync(pdf).subarray(0, 4).toString()).toBe("%PDF");

    // loop A-B on (about 2 s -> 6 s): "back to the start" and Stop go to A,
    // and the export offers only the loop by default
    const tl = (await page.getByTestId("timeline").boundingBox())!;
    await page.mouse.move(tl.x + tl.width * 0.25, tl.y + 15);
    await page.mouse.down();
    await page.mouse.move(tl.x + tl.width * 0.5, tl.y + 15, { steps: 5 });
    await page.mouse.move(tl.x + tl.width * 0.75, tl.y + 15, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByTestId("loop")).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(1500);
    await page.getByTitle(/Torna all'inizio del loop/).click();
    await expect.poll(() => position(page), { timeout: 3_000 }).toBeLessThan(2.4);
    expect(await position(page)).toBeGreaterThan(1.6);
    await page.getByTitle("Stop (torna al punto A)").click();
    await expect.poll(() => position(page), { timeout: 3_000 }).toBeGreaterThan(1.6);
    expect(await position(page)).toBeLessThan(2.4);

    await page.getByTestId("apri-export").click();
    await dialog.getByTestId("export-modo").getByText("Mix").click();
    await expect(dialog.getByTestId("export-parte").getByText(/Solo il loop A-B/)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const countIn = dialog.getByTestId("export-countin");
    if ((await countIn.getAttribute("aria-checked")) === "true") await countIn.click();
    await dialog.getByTestId("export-formato").getByText("WAV").click();
    await dialog.getByTestId("export-avvia").click();
    const findLoopFile = () => fs.readdirSync(out).find((f) => f.includes("tratto"));
    await expect.poll(findLoopFile, { timeout: 60_000 }).toBeTruthy();
    await expect(lastJob()).toHaveAttribute("data-state", "completato", { timeout: 60_000 });
    const loopFile = findLoopFile();
    expect(loopFile).toMatch(/^Isola Aux - Brano di prova \(tratto 0\.0[12]-0\.0[567]\)\.wav$/);
    expect(wavSeconds(path.join(out, loopFile!))).toBeGreaterThan(3.5);
    expect(wavSeconds(path.join(out, loopFile!))).toBeLessThan(4.5);

    // playlist: options -> summary ("Conferma") -> second question ("Sì, esporta")
    await page.getByRole("button", { name: "Libreria" }).click();
    await page.getByTestId("playlist-Studio").click();
    await page.getByTestId("esporta-playlist").click();
    await dialog.getByTestId("export-modo").getByText("Mix").click();
    await dialog.getByTestId("export-formato").getByText("MP3").click();
    await dialog.getByTestId("export-avvia").click();
    const summary = page.getByTestId("riepilogo-export");
    await expect(summary.getByTestId("riepilogo-brani")).toHaveText("2");
    await summary.getByRole("button", { name: "Conferma" }).click();
    await page.getByTestId("conferma-export").getByRole("button", { name: "Sì, esporta" }).click();
    await expect(page.getByTestId("export-job").filter({ hasText: "Studio" })).toHaveAttribute(
      "data-state",
      "completato",
      { timeout: 60_000 },
    );
    expect(fs.readdirSync(path.join(out, "Studio")).sort()).toEqual([
      "01 - Isola Aux - Brano di prova.mp3",
      "02 - Isola Aux - Secondo brano.mp3",
    ]);
    await page.screenshot({ path: path.join(shots, "18-export-playlist.png") });
  } finally {
    await app.close();
  }
});

test("about: name, version, author link, license, third-party components", async () => {
  const data = path.join(root, "temp", "e2e-data-about");
  makeSong(data, 5);
  const { app, page } = await launch(data);
  try {
    await expect(page.getByText("La tua libreria")).toBeVisible({ timeout: 90_000 });
    // the link must not open a real browser: record what the main process would open
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as unknown as { __opened: string[] }).__opened = opened;
      shell.openExternal = async (url: string) => {
        opened.push(url);
      };
    });

    await page.getByTestId("about-apri").click();
    const about = page.getByTestId("about");
    await expect(about).toBeVisible();
    await expect(about.getByTestId("about-nome")).toHaveAttribute("aria-label", "Isola Aux");
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8")) as {
      version: string;
    };
    await expect(about.getByTestId("about-versione")).toHaveText(pkg.version);
    expect(await app.evaluate(({ app: a }) => a.getVersion())).toBe(pkg.version);
    await expect(about.getByTestId("about-licenza")).toHaveText("Apache 2.0");
    await expect(about.getByTestId("about-autore")).toHaveText("Alessandro Caforio");

    await about.getByTestId("about-autore").click();
    await expect
      .poll(() => app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened))
      .toEqual(["https://www.linkedin.com/in/alessandrocaforio/"]);

    await about.getByTestId("about-componenti-apri").click();
    const list = about.getByTestId("about-componenti");
    for (const name of ["Electron", "FFmpeg", "Demucs htdemucs_6s", "react", "torch"]) {
      await expect(list.getByText(name, { exact: true })).toBeVisible();
    }
    await expect(list).toContainText("LGPL-2.1-or-later");
    await expect(list).not.toContainText(/(^|[^L])GPL-/);
    await page.screenshot({ path: path.join(shots, "19-about.png") });

    // the terms of use, also here (in development they are never asked at start)
    await expect(about.getByTestId("about-condizioni")).toHaveCount(0);
    await about.getByTestId("about-condizioni-apri").click();
    const terms = about.getByTestId("about-condizioni");
    await expect(terms).toContainText("studio musicale personale e non commerciale");
    await expect(terms).toContainText("LRCLIB");
    let withLink = false;
    if (withLink) await expect(terms).toContainText("link che inserisci tu");
    else await expect(terms).not.toContainText("link");

    await page.keyboard.press("Escape");
    await expect(about).toBeHidden();
  } finally {
    await app.close();
  }
});
