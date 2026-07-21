// Runnable demo: load a universe manifest, then roll 5 provably-fair items and
// print them as a table. Run with: node examples/roll-demo.mjs
//
// In a real app you'd `import { ... } from "@ekza/stellar-sdk"`; here we import
// the local build so the example runs straight from the repo.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  parseUniverseManifest,
  manifestSkinPools,
  pickSkin,
  rollItem,
  seedToHex,
  splitmix64,
} from "../dist/index.js";

const manifest = parseUniverseManifest(
  JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL("./wotori-starter-pack.manifest.json", import.meta.url)
      ),
      "utf8"
    )
  )
);

console.log(
  `Universe: ${manifest.universe} — ${manifest.avatars.length} avatars, ${manifest.modifiers.length} skins\n`
);

const pools = manifestSkinPools(manifest);
const baseTypes = ["Weapon", "Head", "Armor", "Charm"];

console.log("seed(hex)          base    rarity     affixes");
console.log("-".repeat(72));

// Derive 5 distinct seeds from a base value (stand-in for on-chain slothash).
let state = 0xa11ce5eedn;
for (let i = 0; i < 5; i += 1) {
  const step = splitmix64(state);
  state = step.next;
  const seed = step.value;
  const baseType = baseTypes[Number(seed % 4n)];
  const item = rollItem(seed, baseType);
  const skin = pickSkin(pools[baseType] ?? [], i);
  const affixes = item.affixes
    .map((a) => `${a.kind}+${a.value}${a.element ? `(${a.element})` : ""}`)
    .join(" ");
  console.log(
    `${seedToHex(seed).slice(0, 18)} ${baseType.padEnd(7)} ${item.rarity.padEnd(
      10
    )} ${affixes}   ${skin ? `[skin: ${skin.label}]` : ""}`
  );
}
