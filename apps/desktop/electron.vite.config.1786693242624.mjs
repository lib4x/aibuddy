// electron.vite.config.ts
import { resolve } from "path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

var __electron_vite_injected_dirname = "D:\\Jonathan\\js\\aibuddy.day\\aibuddy\\apps\\desktop";
var electron_vite_config_default = defineConfig({
  main: {
    build: {
      externalizeDeps: {
        // Workspace packages ship only TS source (no built dist), so they must
        // be bundled rather than externalized/required at runtime.
        exclude: ["@aibuddy/common", "@aibuddy/core", "@aibuddy/http"],
      },
    },
  },
  preload: {
    build: {
      externalizeDeps: {
        exclude: ["@aibuddy/common"],
      },
    },
  },
  renderer: {
    envPrefix: "AIBUDDY_",
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@": resolve(__electron_vite_injected_dirname, "../../packages/app/src"),
      },
    },
    server: {
      port: 8002,
    },
  },
});
export { electron_vite_config_default as default };
