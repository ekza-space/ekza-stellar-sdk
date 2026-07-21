// Runnable demo of the cross-world BRIDGE: load a universe manifest and fold
// every avatar + item into the normalized `BridgedAsset` shape any app can
// render — the same shape the on-chain path produces. Run with:
//   node examples/bridge-demo.mjs
//
// In a real app you'd `import { ... } from "@ekza/stellar-sdk/bridge"`; here we
// import the local build so the example runs straight from the repo.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadUniverseFromManifest, splitBridged } from "../dist/bridge.js";

const manifestUrl = fileURLToPath(
  new URL("./wotori-starter-pack.manifest.json", import.meta.url)
);

// Inject a tiny file:// fetch so the zero-dep manifest loader runs in Node.
const fetchImpl = async (url) => ({
  ok: true,
  status: 200,
  json: async () => JSON.parse(readFileSync(url, "utf8")),
});

const assets = await loadUniverseFromManifest(manifestUrl, { fetchImpl });
const { characters, items } = splitBridged(assets);

console.log(
  `Bridged ${assets.length} assets — ${characters.length} characters, ${items.length} items\n`
);

console.log("CHARACTERS");
console.log("kind     faction   name                       source");
console.log("-".repeat(64));
for (const c of characters.slice(0, 6)) {
  console.log(
    `${c.kind.padEnd(8)} ${(c.faction ?? "-").padEnd(9)} ${c.name.padEnd(
      26
    )} ${c.provenance.source}`
  );
}

console.log("\nITEMS");
console.log("kind   slot     rarity      name                     skin");
console.log("-".repeat(72));
for (const i of items.slice(0, 6)) {
  console.log(
    `${i.kind.padEnd(6)} ${(i.slot ?? "-").padEnd(8)} ${(
      i.rarity ?? "-"
    ).padEnd(11)} ${i.name.padEnd(24)} ${i.skin.source}`
  );
}

console.log("\nExample bridged character (full shape):");
console.log(JSON.stringify(characters[0], null, 2));
