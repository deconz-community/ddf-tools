import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: {
      store: "src/store/index.ts",
      gateway: "src/gateway/index.ts",
      "gateway/node": "src/gateway/node/index.ts",
    },
    tsconfig: "tsconfig.pack.json",
    format: "esm",
    platform: "neutral",
    dts: true,
    // The core lives in its own chunk so every entry shares one `ApiError` class.
    outputOptions: {
      codeSplitting: {
        // Declarations (`.d.ts`) stay out of the group: they get their own chunks.
        groups: [{ name: "core", test: /[\\/]src[\\/]core[\\/][^\\/]+(?<!\.d)\.ts$/ }],
      },
    },
  },
  resolve: {
    alias: {
      // Tests run the store app in memory, which imports the bundler from source.
      "@deconz-community/ddf-bundler": `${import.meta.dirname}/../bundler/index.ts`,
    },
  },
});
