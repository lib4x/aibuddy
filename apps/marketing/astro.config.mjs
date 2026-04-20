import mdx from "@astrojs/mdx";
import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import icon from "astro-icon";
import { defineConfig } from "astro/config";

import remarkInlineSvg from "./src/integrations/remark-inline-svg.mjs";
import remarkMermaidRaw from "./src/integrations/remark-mermaid-raw.mjs";

export default defineConfig({
  // Required for sitemap + canonical URLs + absolute OG meta.
  // Override via SITE_URL env if deploying to a different domain.
  site: process.env.SITE_URL ?? "https://zapvol.com",
  integrations: [mdx(), react(), icon(), sitemap()],
  markdown: {
    // remark plugins (run before Shiki):
    // - remarkInlineSvg: replace ![](/docs/images/xxx.svg) with the inlined <svg> so the
    //   page-level @font-face (Recursive Variable) reaches SVG <text>. `<img>`-loaded SVGs
    //   run in a restricted context where @font-face url() requests are blocked.
    // - remarkMermaidRaw: bypass syntax highlighting on ```mermaid fences and emit
    //   <div class="mermaid"> blocks the client-side runtime picks up (see DocsLayout).
    remarkPlugins: [remarkInlineSvg, remarkMermaidRaw],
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
