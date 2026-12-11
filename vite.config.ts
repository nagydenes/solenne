import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

import { rings } from "./src/data/rings.ts";

/**
 * Static build for GitHub Pages.
 *
 * The site is served from https://<user>.github.io/solenne/, so the build's
 * base is /solenne/ (the router's basepath follows it). `bun run dev` stays
 * at the root. BASE_PATH overrides it, e.g. "/" for a custom domain.
 *
 * Every page is prerendered to plain HTML: the home page and one page per
 * ring, written as ring/<slug>.html so /solenne/ring/<slug> is served without
 * a redirect. Any other path gets 404.html, the SPA shell: it boots the app,
 * which shows the route's not-found page.
 */
const PAGES_BASE = process.env["BASE_PATH"] ?? "/solenne/";

const CLIENT_OUT = "dist/client";

/** after prerendering: the SPA shell doubles as GitHub Pages' 404 page */
function githubPages404(): Plugin {
  return {
    name: "solenne:github-pages-404",
    apply: "build",
    enforce: "post",
    buildApp: {
      order: "post",
      async handler() {
        const shell = join(CLIENT_OUT, "_shell.html");
        if (!existsSync(shell)) throw new Error(`${shell} was not prerendered`);
        copyFileSync(shell, join(CLIENT_OUT, "404.html"));
      },
    },
  };
}

export default defineConfig(({ command }) => ({
  base: command === "build" ? PAGES_BASE : "/",
  server: { host: "::", port: 8080 },
  css: { transformer: "lightningcss" },
  resolve: {
    tsconfigPaths: true,
    dedupe: ["react", "react-dom", "@tanstack/react-query", "@tanstack/query-core"],
  },
  plugins: [
    tailwindcss(),
    tanstackStart({
      // The shell is rendered at "/" like the home page; the hash only keeps
      // the two apart in the prerender queue, which is keyed by path.
      spa: { enabled: true, maskPath: "/#shell" },
      prerender: { enabled: true, crawlLinks: false, autoSubfolderIndex: false },
      pages: [{ path: "/" }, ...rings.map((r) => ({ path: `/ring/${r.slug}` }))],
    }),
    viteReact(),
    githubPages404(),
  ],
}));
