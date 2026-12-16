// Compiles the Electron main process and preload (TypeScript -> CommonJS) into dist/app.
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist", "app");
mkdirSync(out, { recursive: true });

const common = {
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  external: ["electron"],
  sourcemap: true,
  logLevel: "warning",
};
await build({
  ...common,
  entryPoints: [join(root, "app", "main.ts")],
  outfile: join(out, "main.cjs"),
});
await build({
  ...common,
  entryPoints: [join(root, "app", "preload.ts")],
  outfile: join(out, "preload.cjs"),
});
cpSync(join(root, "app", "assets"), join(out, "assets"), { recursive: true });
console.log("app compilata in dist/app");
