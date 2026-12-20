# Ekza TypeScript SDK

**Ekza TS SDK** (`@ekza/ts-sdk`) connects browser and Node.js applications to
Ekza. Choose the module for your use case.

| Task | Import |
| --- | --- |
| Load verified Registry avatars in a browser | [`@ekza/ts-sdk/web`](#browser-avatars) |
| Read approved releases or connect an account | [`@ekza/ts-sdk/catalog`](#registry-v2-and-space-accounts) |
| Resolve a purchased avatar | `@ekza/ts-sdk/passport` |
| Load characters and items from a universe | `@ekza/ts-sdk/bridge` |
| Decode avatars held in a Solana wallet | `@ekza/ts-sdk/avatars` |

The SDK family uses **Ekza + language or engine + SDK**. Ekza Swift SDK
targets Swift applications. Ekza Bevy SDK integrates with the Bevy engine.
Browser APIs live in the TypeScript package under `/web`. Stellar names the
universe protocol and its data types.

## Install

This revision is available from Git. Set `EKZA_TS_SDK_REV` to the full commit
ID of the revision you want, then install it in your application.

```sh
npm install "@ekza/ts-sdk@git+https://github.com/ekza-space/ekza-stellar-sdk.git#${EKZA_TS_SDK_REV:?Set the SDK revision}"
```

For `/avatars` or `/web3`, also install `@solana/web3.js@^1.90.0`.

### Migrating existing apps

Change the dependency key and import prefix from `@ekza/stellar-sdk` to
`@ekza/ts-sdk` in the same change. Keep each subpath, update any TypeScript
path mappings or bundler filters and regenerate the lockfile. Existing
projects pinned to older commits can keep their original imports. The
rename leaves exported functions, protocol identifiers and saved data intact.

## Universes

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
  `@ekza/ts-sdk/web3` subpath, while wallet-owned avatar NFT decoding lives
  in `@ekza/ts-sdk/avatars`. Both peer-depend on `@solana/web3.js`; the core
  never pulls it in.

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
import { loadUniverseFromManifest, splitBridged } from "@ekza/ts-sdk/bridge";

const assets = await loadUniverseFromManifest("https://arena.ekza.space/starter-pack/manifest.json");
const { characters, items } = splitBridged(assets);
// characters[0] = { kind: "avatar", name, faction, skin: { image, source, ref }, provenance: { universe, source: "manifest" } }
```

**On-chain path (published Stellar releases, offline-safe):**

```ts
import { loadBridgedAssetsOnchain } from "@ekza/ts-sdk/bridge";

// Accepts an rpc url, an ArenaRegistryConfig, or a web3.js Connection ({ rpcEndpoint }).
const published = await loadBridgedAssetsOnchain("https://api.devnet.solana.com");
// each: { kind, name, skin, provenance: { source: "stellar-onchain", assetPubkey, arenaAssetPubkey } }
```

**Both sources at once** — "everything playable from this universe, whether it
was published on-chain or curated in a manifest" (on-chain wins on id clash):

```ts
import { EkzaBridge } from "@ekza/ts-sdk/bridge";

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
import { loadUniverseManifest, manifestSkinPools } from "@ekza/ts-sdk";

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
import { rollItem, verifyRoll, seedToHex } from "@ekza/ts-sdk";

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
import { fetchEquippedSetForOwner } from "@ekza/ts-sdk/web3";

const connection = new Connection("https://api.devnet.solana.com");
const owner = new PublicKey(walletAddress);

const equipped = await fetchEquippedSetForOwner(connection, owner);
// { source: "record" | "legacy" | "none", slots: { Weapon: mint?, Head: mint?, ... } }
```

### 4. Load the same owned avatar in every app

```ts
import { Connection } from "@solana/web3.js";
import { loadOwnedAvatars } from "@ekza/ts-sdk/avatars";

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
| **affix** | `@ekza/ts-sdk` | `rollItem`, `splitmix64`, `verifyRoll`, `seedToHex`, `parseSeed`, the affix tables and rarity weights. The provably-fair engine. |
| **universe** | `@ekza/ts-sdk` | `loadUniverseManifest`, `parseUniverseManifest`, `resolveManifestAsset`, `manifestSkinPools`, `pickSkin`. Load and consume universe drops. |
| **assets** | `@ekza/ts-sdk` | `resolveSkin`, `ipfsUrl`, `normalizeCid`, `DEFAULT_IPFS_GATEWAY`. Turn a skin ref (Builtin / IPFS / Stellar asset) into a renderable image. |
| **metadata** | `@ekza/ts-sdk` | `buildItemMetadata`. Metaplex-style item metadata. |
| **chain** | `@ekza/ts-sdk` | Borsh decoders (`decodeArenaItem`, `decodeEquipmentRecord`, `equippedSetFromRecord`, …) + offline-safe registry client. Raw JSON-RPC, no web3.js. |
| **bridge** | `@ekza/ts-sdk/bridge` | `loadUniverseFromManifest`, `loadBridgedAssetsOnchain`, `EkzaBridge`, `bridgeManifest`, `bridgeArenaAsset`, `splitBridged`. Fold Stellar-born characters/items (on-chain **or** manifest) into one render-ready `BridgedAsset`. Zero-dep. |
| **avatars** | `@ekza/ts-sdk/avatars` | `loadOwnedAvatars`, `EkzaAvatar`, metadata parsing and model URL helpers. Decode wallet-owned 3D avatar NFTs through SPL + Metaplex. Peer-deps `@solana/web3.js`. |
| **web3** | `@ekza/ts-sdk/web3` | PDA derivations (`arenaItemPda`, `playerAvatarPda`, `equipmentRecordPda`, …) and `fetchEquippedSet(ForOwner)`. Peer-deps `@solana/web3.js`. |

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
npm run test:package
```

## License

MIT © Wotori Studio

## Registry v2 and Space accounts

`@ekza/ts-sdk/catalog` adds `RegistryClient`, `parseCatalogue`, `spaceAvatars`,
`downloadSpaceAvatar` and the verified network-reference codec. The entry has no
wallet dependency. It rejects partial v2 responses and ambiguous releases; downloads
verify the exact size, SHA-256 and GLB envelope before returning a Blob.

Account connections default to `library`. Only explicit `device("space-session")`
consent permits `session(token)` for Space identity. Existing library-only tokens
remain unable to sign in. Browser Space uses its realtime server as a broker; the
private Registry account API intentionally has no general browser CORS.

A game server must independently admit the chosen revision/hash. Client-side
validation alone is not admission. Owned avatars still require the passport flow.

## Browser avatars

Use `@ekza/ts-sdk/web` to load verified Registry VRMs in a browser game.
The module exports TypeScript types, ESM and CommonJS. It works without a
wallet, React, Three.js or a Socket.IO client. Use a secure browser context
with Fetch, Web Crypto and Blob URLs. This entry is available from this Git
revision. Pin it when installing from Git.

```ts
import { RegistryClient, WebAvatarLibrary } from "@ekza/ts-sdk/web";

const registry = new RegistryClient("https://registry.ekza.io");
const library = new WebAvatarLibrary({ concurrency: 3, timeoutMs: 60_000 });
const choices = library.replaceCatalogue(await registry.catalogue("ekza-space"));

async function wear(id: string, signal: AbortSignal) {
  const avatar = library.find(id);
  if (!avatar) throw new Error("This avatar is unavailable.");
  const model = await library.acquire(avatar, signal);
  // Supply model.objectUrl to your VRM renderer. Keep the lease until unmount.
  return model;
}
```

- **Discovery.** Use one library per Registry origin and project. Pass the
  game's project ID to `catalogue` for the universal `vrm-humanoid-v1`
  profile. The default project is `ekza-space`. Results are free Studio
  releases approved for that exact game and profile. Keep the license and
  attribution visible. A valid empty list withdraws all choices. On a failed
  refresh keep the previous list. Never convert a failure into an empty list.
- **Server integration.** A game may instead pass a complete approved list
  from its trusted server to `replaceCatalogue`. Never populate the list
  from other players or user input. Resolve a network descriptor through
  `library.resolveReference(value)` before acquiring it. Unknown descriptors
  return undefined. The game server still checks the ID, revision and hash
  on equip. A verified model is separate from permission to wear it.
- **Resources.** Concurrent consumers share a verified transfer and object
  URL for the same rendition. The signal cancels a pending acquisition.
  Call `model.release()` on replacement, unmount, renderer failure or late
  completion after cancellation. Only the last release revokes a shared URL.
  Remove withdrawn models from the scene when replacing the list. Call
  `library.clear()` on teardown to cancel pending loads and revoke all URLs.
  Dispose the renderer's GPU resources separately.
- **Validation.** Downloads check exact byte count, SHA-256 and
  the GLB header. The host owns rig compatibility, GPU budgets and rendering.
  Keep purchased content on the entitlement path and account tokens in the
  host's session layer.
