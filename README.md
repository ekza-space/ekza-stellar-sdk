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
- **On-chain reads opt-in.** PDA derivations/account fetches live in the
  `@ekza/stellar-sdk/web3` subpath, while wallet-owned avatar NFT decoding lives
  in `@ekza/stellar-sdk/avatars`. Both peer-depend on `@solana/web3.js`; the core
  never pulls it in.

## Install

```sh
npm install @ekza/stellar-sdk
# only if you use the /web3 or /avatars subpaths (on-chain reads):
npm install @solana/web3.js
```

## The Bridge — a character created on Stellar shows up in your app in 3 lines

This is the strategic core of the SDK. An artist creates a character or item in
a **Stellar universe**; it is either *published on-chain* (a Stellar release →
the Ekza **Arena registry**) or *exported* to a curated **universe manifest**.
The bridge folds **both** origins into one normalized, render-ready shape —
`BridgedCharacter` / `BridgedItem` — so your app renders a Stellar-born asset
exactly like Ekza Arena does, without ever branching on where it came from.

```
Stellar universe ─┬─ publish / release ─▶ Arena on-chain registry ─┐
                  │                        (ArenaAssetData PDAs)    ├─▶ BridgedAsset ─▶ your app
                  └─ curated export ─────▶ universe manifest (JSON) ┘
```

**Manifest path (zero dependencies):**

```ts
import { loadUniverseFromManifest, splitBridged } from "@ekza/stellar-sdk/bridge";

const assets = await loadUniverseFromManifest("https://arena.ekza.space/starter-pack/manifest.json");
const { characters, items } = splitBridged(assets);
// characters[0] = { kind: "avatar", name, faction, skin: { image, source, ref }, provenance: { universe, source: "manifest" } }
```

**On-chain path (published Stellar releases, offline-safe):**

```ts
import { loadBridgedAssetsOnchain } from "@ekza/stellar-sdk/bridge";

// Accepts an rpc url, an ArenaRegistryConfig, or a web3.js Connection ({ rpcEndpoint }).
const published = await loadBridgedAssetsOnchain("https://api.devnet.solana.com");
// each: { kind, name, skin, provenance: { source: "stellar-onchain", assetPubkey, arenaAssetPubkey } }
```

**Both sources at once** — "everything playable from this universe, whether it
was published on-chain or curated in a manifest" (on-chain wins on id clash):

```ts
import { EkzaBridge } from "@ekza/stellar-sdk/bridge";

const bridge = new EkzaBridge({
  manifestUrl: "https://arena.ekza.space/starter-pack/manifest.json",
  chain: "https://api.devnet.solana.com", // optional; omit to stay manifest-only
});

const characters = await bridge.characters(); // BridgedCharacter[]
const items = await bridge.items();           // BridgedItem[]
```

Every bridged asset carries the same fields regardless of source:
`{ id, name, kind, faction?, slot?, rarity?, statsDelta?, skin: { image, source, ref }, provenance }`.
Run it: `node examples/bridge-demo.mjs`.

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

### 4. Load the same owned avatar in every app

```ts
import { Connection } from "@solana/web3.js";
import { loadOwnedAvatars } from "@ekza/stellar-sdk/avatars";

const connection = new Connection("https://api.devnet.solana.com");
const avatars = await loadOwnedAvatars(connection, walletAddress, {
  // In Vite, pass import.meta.env.VITE_IPFS_GATEWAY here when configured.
  ipfsGateway: "https://ekza.mypinata.cloud/ipfs/",
});

// { mint, owner, seed: mint, name, modelUrl, traits }
renderCharacter(avatars[0]?.modelUrl);
```

The loader uses SPL ownership plus Metaplex metadata. Only NFTs with a GLB/VRM
model are returned. IPFS model references are normalized to a browser-fetchable
gateway URL, while metadata fetching retries the established fallback gateways.

## API overview

| Module | Import from | What it gives you |
|---|---|---|
| **affix** | `@ekza/stellar-sdk` | `rollItem`, `splitmix64`, `verifyRoll`, `seedToHex`, `parseSeed`, the affix tables and rarity weights. The provably-fair engine. |
| **universe** | `@ekza/stellar-sdk` | `loadUniverseManifest`, `parseUniverseManifest`, `resolveManifestAsset`, `manifestSkinPools`, `pickSkin`. Load and consume universe drops. |
| **assets** | `@ekza/stellar-sdk` | `resolveSkin`, `ipfsUrl`, `normalizeCid`, `DEFAULT_IPFS_GATEWAY`. Turn a skin ref (Builtin / IPFS / Stellar asset) into a renderable image. |
| **metadata** | `@ekza/stellar-sdk` | `buildItemMetadata`. Metaplex-style item metadata. |
| **chain** | `@ekza/stellar-sdk` | Borsh decoders (`decodeArenaItem`, `decodeEquipmentRecord`, `equippedSetFromRecord`, …) + offline-safe registry client. Raw JSON-RPC, no web3.js. |
| **bridge** | `@ekza/stellar-sdk/bridge` | `loadUniverseFromManifest`, `loadBridgedAssetsOnchain`, `EkzaBridge`, `bridgeManifest`, `bridgeArenaAsset`, `splitBridged`. Fold Stellar-born characters/items (on-chain **or** manifest) into one render-ready `BridgedAsset`. Zero-dep. |
| **avatars** | `@ekza/stellar-sdk/avatars` | `loadOwnedAvatars`, `EkzaAvatar`, metadata parsing and model URL helpers. Decode wallet-owned 3D avatar NFTs through SPL + Metaplex. Peer-deps `@solana/web3.js`. |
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

## Registry v2 and Space accounts (unreleased)

`@ekza/stellar-sdk/catalog` adds `RegistryClient`, `parseCatalogue`, `spaceAvatars`,
`downloadSpaceAvatar` and the verified network-reference codec. The entry has no
wallet dependency. It rejects partial v2 responses and ambiguous releases; downloads
verify the exact size, SHA-256 and GLB envelope before returning a Blob.

Account connections default to `library`. Only explicit `device("space-session")`
consent permits `session(token)` for Space identity. Existing library-only tokens
remain unable to sign in. Browser Space uses its realtime server as a broker; the
private Registry account API intentionally has no general browser CORS.

A game server must independently admit the chosen revision/hash. Client-side
validation alone is not admission. Owned avatars still require the passport flow.
