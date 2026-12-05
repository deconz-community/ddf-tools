import path, { resolve } from "node:path";
import { defineConfig } from "vite-plus";

// https://vitejs.dev/config/
export default defineConfig({
  build: {
    // A build for Node, not the browser: `node:*` modules stay imports
    // instead of being replaced by empty browser stubs.
    ssr: resolve(__dirname, "src/index.ts"),
    lib: {
      entry: resolve(__dirname, "src/index.ts"),
      formats: ["es"],
    },
  },
  // Every dependency goes in the bundle: Node resolves and loads one file
  // instead of a hundred from node_modules, a third of the startup time.
  ssr: { noExternal: true },
  resolve: {
    mainFields: ["module", "jsnext:main", "jsnext"],
    alias: {
      "@deconz-community/ddf-bundler": path.resolve(__dirname, "../bundler/index.ts"),
      "@deconz-community/ddf-validator": path.resolve(__dirname, "../validator/index.ts"),
      "@deconz-community/api-client/store": path.resolve(
        __dirname,
        "../api-client/src/store/index.ts",
      ),
      // Before `/gateway`: the first alias that matches wins.
      "@deconz-community/api-client/gateway/node": path.resolve(
        __dirname,
        "../api-client/src/gateway/node/index.ts",
      ),
      "@deconz-community/api-client/gateway": path.resolve(
        __dirname,
        "../api-client/src/gateway/index.ts",
      ),
      "~/": `${path.resolve(__dirname, "src")}/`,
    },
  },
});
