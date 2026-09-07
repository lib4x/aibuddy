import { resolve } from "path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

export default defineConfig({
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
        "@": resolve(__dirname, "../../packages/app/src"),
      },
    },
    server: {
      port: 8002,
    },
  },
});
