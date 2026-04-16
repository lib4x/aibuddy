import mdx from "@astrojs/mdx";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import icon from "astro-icon";
import { defineConfig } from "astro/config";

import remarkMermaidRaw from "./src/integrations/remark-mermaid-raw.mjs";

export default defineConfig({
  integrations: [mdx(), react(), icon()],
  markdown: {
    // remark plugin runs before Shiki, so ```mermaid fences bypass syntax highlighting
    // and emit <div class="mermaid">...</div> blocks the client-side Mermaid runtime
    // picks up. See src/layouts/DocsLayout.astro for the init script.
    remarkPlugins: [remarkMermaidRaw],
    shikiConfig: {
      themes: {
        light: "github-light",
        dark: "github-dark",
      },
    },
  },
  vite: {
    plugins: [tailwindcss()],
  },
  output: "static",
});
