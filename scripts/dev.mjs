// Development mode: Vite dev server (instant UI reload) + Electron pointed at it.
// Usage: npm run dev   (after loading scripts/env.ps1)
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

await import("./build-app.mjs"); // compile main + preload
const server = await createServer({ configFile: path.join(root, "ui", "vite.config.ts") });
await server.listen();
const url = server.resolvedUrls?.local[0] ?? "http://localhost:5183/";
console.log(`UI in sviluppo su ${url}`);

const electronBin = path.join(root, "node_modules", "electron", "dist", "electron.exe");
const child = spawn(electronBin, [root], {
  stdio: "inherit",
  env: { ...process.env, ISOLA_ROOT: root, ISOLA_DEV_URL: url },
});
child.on("exit", async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
