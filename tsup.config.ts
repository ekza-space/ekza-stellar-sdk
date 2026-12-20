import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    bridge: "src/bridge/index.ts",
    avatars: "src/avatars/index.ts",
    web: "src/web/index.ts",
    catalog: "src/catalog/index.ts",
    passport: "src/passport/index.ts",
    web3: "src/web3.ts",
    chain: "src/chain/index.ts",
    assets: "src/assets/index.ts",
    metadata: "src/metadata/index.ts",
    universe: "src/universe/index.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
  treeshake: true,
  // @solana/web3.js is a (optional) peer dependency — never bundle it.
  external: ["@solana/web3.js"],
});
