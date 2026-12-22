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

export default defineConfig(({ mode }) => {
  const demo = mode === "demo";
  return {
    root: "src/web",
    // GitHub Pages serves the demo from /repoready/. The local server uses the root.
    base: demo ? "/repoready/" : "/",
    plugins: [react(), contentPolicy(demo)],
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
