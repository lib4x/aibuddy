import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "wxt";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));

// Origins that may send `chrome.runtime.sendMessage` to this extension.
// In dev the pairing page is the Vite web app on :8000; in prod it's the
// deployed web app. Keep both so a single build works across envs.
const EXTERNALLY_CONNECTABLE_MATCHES = [
  "http://localhost:8000/*",
  "http://127.0.0.1:8000/*",
  "https://app.aibuddy.day/*",
];

export default defineConfig({
  srcDir: "src",
  publicDir: `${projectRoot}public`,
  modules: ["@wxt-dev/module-react", "@wxt-dev/auto-icons"],
  manifest: {
    name: "Aibuddy Browser Bridge",
    description:
      "Let your Aibuddy agent read information from your already-logged-in browser, with a full audit trail and one-click stop.",
    permissions: ["activeTab", "storage", "tabs", "scripting", "debugger", "sidePanel", "idle"],
    host_permissions: ["<all_urls>"],
    externally_connectable: {
      matches: EXTERNALLY_CONNECTABLE_MATCHES,
    },
  },
  autoIcons: {
    baseIconPath: "assets/logo.svg",
    // Don't mutate the brand icon in dev — `pnpm dev:ext` runs in an isolated
    // Chrome profile already, so dev/prod installs don't collide. Default
    // "grayscale" kills brand color, "overlay" covers half the logo; both
    // break visual identity for a problem we don't actually have.
    developmentIndicator: false,
  },
  vite: () => ({
    plugins: [tailwindcss()],
  }),
});
