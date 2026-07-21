# @ekza/stellar-sdk

**Build web apps on top of the Ekza multiverse.**

Ekza is a multiverse of art universes on Solana. Artists register their worlds —
characters, gear, relics — as on-chain universes through the Stellar protocol.
Anyone can then random-mint unique assets from those universes: every mint is a
provably-fair seeded roll with its own affixes and rarity (up to Mythic 1/1000),
and the look (skin) is decoupled from the power (stats). This SDK is the
developer surface for consuming that multiverse: load a universe, roll and verify
items, resolve skins, and read a player's on-chain loadout — so you can build
your own game or app on the same assets that power Ekza Arena.

- **Zero-dependency core.** The roll engine, manifests, skin/IPFS resolution, and
  the arena Borsh decoders are pure TypeScript over `fetch`. Runs in Node ≥18 and
  the browser.
- **Provably fair, byte-for-byte.** The roll engine is identical to the on-chain
  Rust generator — the same seed produces the same item everywhere. Verify any
  drop from its seed.
- **On-chain reads opt-in.** PDA derivations and account fetches live in the
  `@ekza/stellar-sdk/web3` subpath, which peer-depends on `@solana/web3.js`. The
  core never pulls it in.

## Install

```sh
npm install @ekza/stellar-sdk
# only if you use the /web3 subpath (on-chain reads):
npm install @solana/web3.js
```

## Quickstart

### 1. Load a universe manifest and render its skins

```ts
import { loadUniverseManifest, manifestSkinPools } from "@ekza/stellar-sdk";

const universe = await loadUniverseManifest(
  "https://arena.ekza.space/starter-pack/manifest.json"
);

console.log(universe.universe, universe.avatars.length, "avatars");
for (const avatar of universe.avatars) {
  // avatar.portrait is a ready-to-render image URL
  render(avatar.name, avatar.portrait);
}

// Group the mintable gear skins by base type for a mint UI:
const pools = manifestSkinPools(universe);
```

### 2. Roll a provably-fair item — and verify it

```ts
import { rollItem, verifyRoll, seedToHex } from "@ekza/stellar-sdk";

// A seed is the entropy source (on-chain it's a slothash; anywhere it's a u64).
const seed = 0x123456789abcdef0n;
const item = rollItem(seed, "Weapon");
// { rarity: "Common", tier: 1, affixes: [{ kind: "FlatAtk", value: 8, ... }], ... }

// Anyone holding the seed can prove the roll wasn't tampered with:
const check = verifyRoll(seedToHex(seed), "Weapon", {
  rarity: item.rarity,
  tier: item.tier,
  affixes: item.affixes,
});
console.log(check.ok); // true — mismatches: []
```

### 3. Read a player's on-chain equipped set

```ts
import { Connection, PublicKey } from "@solana/web3.js";
import { fetchEquippedSetForOwner } from "@ekza/stellar-sdk/web3";

const connection = new Connection("https://api.devnet.solana.com");
const owner = new PublicKey(walletAddress);

const equipped = await fetchEquippedSetForOwner(connection, owner);
// { source: "record" | "legacy" | "none", slots: { Weapon: mint?, Head: mint?, ... } }
```

## API overview

| Module | Import from | What it gives you |
|---|---|---|
| **affix** | `@ekza/stellar-sdk` | `rollItem`, `splitmix64`, `verifyRoll`, `seedToHex`, `parseSeed`, the affix tables and rarity weights. The provably-fair engine. |
| **universe** | `@ekza/stellar-sdk` | `loadUniverseManifest`, `parseUniverseManifest`, `resolveManifestAsset`, `manifestSkinPools`, `pickSkin`. Load and consume universe drops. |
| **assets** | `@ekza/stellar-sdk` | `resolveSkin`, `ipfsUrl`, `normalizeCid`, `DEFAULT_IPFS_GATEWAY`. Turn a skin ref (Builtin / IPFS / Stellar asset) into a renderable image. |
| **metadata** | `@ekza/stellar-sdk` | `buildItemMetadata`. Metaplex-style item metadata. |
| **chain** | `@ekza/stellar-sdk` | Borsh decoders (`decodeArenaItem`, `decodeEquipmentRecord`, `equippedSetFromRecord`, …) + offline-safe registry client. Raw JSON-RPC, no web3.js. |
| **web3** | `@ekza/stellar-sdk/web3` | PDA derivations (`arenaItemPda`, `playerAvatarPda`, `equipmentRecordPda`, …) and `fetchEquippedSet(ForOwner)`. Peer-deps `@solana/web3.js`. |

Run the example: `node examples/roll-demo.mjs`.

## For creators

This SDK is the **consumer** side — building apps on universes. To *register* a
universe (create universes, add assets with lineage, set contributor shares,
finalize releases with revenue vaults), use the on-chain program SDK in
[`solana-stellar`](https://github.com/ekza-space/solana-stellar).

## Development

```sh
npm install
npm test         # vitest — includes the golden-vector parity suite
npm run build    # tsup → dist (esm + cjs + d.ts)
npm run typecheck
```

## License

MIT © Wotori Studio
