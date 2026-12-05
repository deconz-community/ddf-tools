import path, { resolve } from "node:path";
import { defineConfig, lazyPlugins } from "vite-plus";
import { VitePluginNode } from "vite-plugin-node";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: lazyPlugins(() => [
    // TODO: Do I need this ?
    VitePluginNode({
      adapter: "express",
      appPath: resolve(__dirname, "src/index.ts"),
    }),
  ]),

  build: {
    rollupOptions: {
      external: [
        "@commander-js/extra-typings",
        "@deconz-community/ddf-bundler",
        "@deconz-community/ddf-validator",
        "base64-js",
        "chalk",
        "commander",
        "fast-glob",
        "ora",
        "zod",
        "zod-validation-error",
      ],
    },
    lib: {
      entry: resolve(__dirname, "src/index.ts"),
      formats: ["es"],
    },
  },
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
