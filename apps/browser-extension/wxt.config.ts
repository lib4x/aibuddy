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
  "https://app.zapvol.com/*",
];

export default defineConfig({
  srcDir: "src",
  publicDir: `${projectRoot}public`,
  modules: ["@wxt-dev/module-react", "@wxt-dev/auto-icons"],
  manifest: {
    name: "Zapvol Browser Bridge",
    description:
      "Let your Zapvol agent act inside your already-logged-in browser, under an explicit per-domain session.",
    permissions: ["activeTab", "storage", "tabs", "scripting", "debugger", "sidePanel"],
    host_permissions: ["<all_urls>"],
    externally_connectable: {
      matches: EXTERNALLY_CONNECTABLE_MATCHES,
    },
  },
  autoIcons: {
    baseIconPath: "assets/logo.svg",
  },
  vite: () => ({
    plugins: [tailwindcss()],
  }),
});
