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
        // These three are bundled into out/main. The other @aibuddy/* leaf
        // packages (ai, memory, tool, skill, knowledge, compaction, sandbox,
        // workbench, errors, logger) stay externalized — required at runtime
        // from their built `dist`. So packaging MUST build the workspace deps
        // first: the package/release scripts run `build:desktop` (turbo, which
        // builds ^deps dist + this out/) before electron-builder.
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
