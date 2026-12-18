import { relative, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const repo = resolve(import.meta.dirname, "../..");
const root = resolve(import.meta.dirname, "src");

function rejectPrivateData(): Plugin {
  return {
    name: "dashboard-private-data-boundary",
    enforce: "pre",
    load(id) {
      const path = relative(repo, id.split(/[?#]/)[0] ?? id).replaceAll("\\", "/");
      if (path.startsWith("node_modules/")) return;
      if (/^(?:data|config)\/|(?:^|\/)private-data\.[jt]s$|(?:^|\/)(?:__tests__|tests?|fixtures?|private|\.auth|\.tracker|duo-autopilot|\.env(?:\..*)?|settings\.json)(\/|$)|\.(test|spec)\./i.test(path)) {
        this.error("Private configuration is unavailable to the dashboard");
      }
      if (/^(?:(?:src|tooling)\/|apps\/(?!dashboard\/)|packages\/(?!(?:contracts|domain)\/))/.test(path)) {
        this.error("Server modules are unavailable to the dashboard");
      }
    },
  };
}

export default defineConfig({
  root,
  envDir: false,
  envPrefix: [],
  plugins: [rejectPrivateData(), react(), tailwindcss(), viteSingleFile()],
  resolve: { alias: { "@": root } },
  build: {
    outDir: resolve(repo, "dist/dashboard"),
    emptyOutDir: true,
  },
  server: {
    fs: {
      allow: ["apps/dashboard/src", "packages/domain/src", "packages/contracts/src", "node_modules"].map(path => resolve(repo, path)),
    },
    proxy: {
      "/api": "http://127.0.0.1:3838",
      "/events": "http://127.0.0.1:3838",
      "/screenshots": "http://127.0.0.1:3838",
    },
  },
});
