import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const here = fileURLToPath(new URL(".", import.meta.url));

/** "@estensioni/x": an optional extension when there is one, else the empty slot
 * ui/src/extensions/x.tsx. */
function extensionSlots(): Plugin {
  const dirs = [path.join(here, "src", "extensions")];
  return {
    name: "isola-estensioni",
    enforce: "pre",
    resolveId(id) {
      if (!id.startsWith("@estensioni/")) return null;
      const name = id.slice("@estensioni/".length);
      for (const dir of dirs) {
        const file = path.join(dir, `${name}.tsx`);
        if (existsSync(file)) return file;
      }
      return null;
    },
  };
}

export default defineConfig({
  root: here,
  base: "./",
  plugins: [extensionSlots(), react(), tailwindcss()],
  build: {
    outDir: fileURLToPath(new URL("../dist/ui", import.meta.url)),
    emptyOutDir: true,
    target: "chrome130",
    chunkSizeWarningLimit: 1500,
  },
  worker: { format: "es" },
  server: { port: 5183, strictPort: true },
  cacheDir: fileURLToPath(new URL("../.cache/vite", import.meta.url)),
});
