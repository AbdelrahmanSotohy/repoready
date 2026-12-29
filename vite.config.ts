import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** Adds a content policy to the built page. The demo may not make any network request at all. */
function contentPolicy(demo: boolean): Plugin {
  const policy = `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; connect-src ${demo ? "'none'" : "'self'"}; base-uri 'none'; form-action 'none'`;
  return {
    name: "repoready-content-policy",
    apply: "build",
    transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: policy }, injectTo: "head-prepend" }],
  };
}

const PAGE = "https://abdelrahmansotohy.github.io/repoready/";

/** Adds the title, text and picture that other sites show when someone shares the link. */
function socialPreview(): Plugin {
  const text = "Checks a project folder or zip for leaked keys, personal data and missing docs. Runs in your browser, nothing is uploaded.";
  const tags: [string, string][] = [
    ["og:type", "website"], ["og:site_name", "RepoReady"], ["og:url", PAGE],
    ["og:title", "RepoReady: know what you are publishing before you publish it"], ["og:description", text],
    ["og:image", `${PAGE}social-preview.png`], ["og:image:width", "1280"], ["og:image:height", "640"],
    ["og:image:alt", "The RepoReady start page: a night lake where each pillar is a file of a project"],
  ];
  return {
    name: "repoready-social-preview",
    apply: "build",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "social-preview.png", source: readFileSync("docs/screenshots/social-preview.png") });
    },
    transformIndexHtml: (html) => ({
      // Browsers ask for the icon again later. As part of the page it needs no request at all.
      html: html.replace(/href="[^"]*favicon\.svg"/, `href="data:image/svg+xml,${encodeURIComponent(readFileSync("src/web/public/favicon.svg", "utf8"))}"`),
      tags: [
        ...tags.map(([property, content]) => ({ tag: "meta", attrs: { property, content }, injectTo: "head" as const })),
        { tag: "meta", attrs: { name: "twitter:card", content: "summary_large_image" }, injectTo: "head" },
        { tag: "link", attrs: { rel: "canonical", href: PAGE }, injectTo: "head" },
      ],
    }),
  };
}

export default defineConfig(({ mode }) => {
  const demo = mode === "demo";
  return {
    root: "src/web",
    // GitHub Pages serves the demo from /repoready/. The local server uses the root.
    base: demo ? "/repoready/" : "/",
    plugins: [react(), contentPolicy(demo), ...(demo ? [socialPreview()] : [])],
    define: { __DEMO__: JSON.stringify(demo) },
    build: {
      outDir: demo ? "../../dist-demo" : "../../dist/web",
      emptyOutDir: true,
      // Inlined scripts would be blocked by the content policy.
      modulePreload: { polyfill: false },
      assetsInlineLimit: 0,
    },
    server: { host: "127.0.0.1" },
  };
});
