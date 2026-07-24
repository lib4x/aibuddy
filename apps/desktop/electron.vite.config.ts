import { resolve } from "path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

export default defineConfig({
  main: {
    build: {
      externalizeDeps: {
        // Workspace packages ship only TS source (no built dist), so they must
        // be bundled rather than externalized/required at runtime.
        exclude: ["@zapvol/common", "@zapvol/backend", "@zapvol/http"],
      },
    },
  },
  preload: {
    build: {
      externalizeDeps: {
        exclude: ["@zapvol/common"],
      },
    },
  },
  renderer: {
    envPrefix: "ZAPVOL_",
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@": resolve(__dirname, "../../packages/app/src"),
      },
    },
    server: {
      port: 8002,
    },
  },
});
