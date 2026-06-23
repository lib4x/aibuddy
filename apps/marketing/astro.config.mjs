import mdx from "@astrojs/mdx";
import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import icon from "astro-icon";
import { defineConfig } from "astro/config";

import inlineSvgWatch from "./src/integrations/inline-svg-watch.mjs";
import remarkInlineSvg from "./src/integrations/remark-inline-svg.mjs";
import remarkMermaidRaw from "./src/integrations/remark-mermaid-raw.mjs";

export default defineConfig({
  // Required for sitemap + canonical URLs + absolute OG meta.
  // Override via SITE_URL env if deploying to a different domain.
  site: process.env.SITE_URL ?? "https://zapvol.com",
  // Bilingual site: English at the root (`/products/web`), Simplified Chinese under a
  // `/zh-cn` prefix (`/zh-cn/products/web`). `prefixDefaultLocale: false` keeps English
  // un-prefixed. Chinese pages live in `src/pages/zh-cn/**`; both render the same
  // bilingual page components (a `lang` prop selects the copy), so markup stays single-source.
  i18n: {
    locales: ["en", "zh-cn"],
    defaultLocale: "en",
    routing: { prefixDefaultLocale: false },
  },
  // inlineSvgWatch: close the dep-tracking gap so SVG edits under
  // public/docs/images/ trigger HMR for MD files that inline them.
  integrations: [mdx(), react(), icon(), sitemap(), inlineSvgWatch()],
  markdown: {
    // remark plugins (run before Shiki):
    // - remarkInlineSvg: replace ![](/docs/images/xxx.svg) with the inlined <svg> so the
    //   page-level @font-face (Geist Mono) reaches SVG <text>. `<img>`-loaded SVGs run in a
    //   restricted context where @font-face url() requests are blocked.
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
