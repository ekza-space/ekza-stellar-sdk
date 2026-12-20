# Arena migration to the Ekza TypeScript SDK

This record uses the original package name from July 2026. For new code
use [the current installation and migration instructions](README.md#install).

## Status — completed locally on 2026-07-21

All eight rows below now consume SDK-owned primitives. Pure chain, Borsh,
metadata and IPFS modules are compatibility shims; the write-path keeps only
the app-specific Anchor provider/SPL surface; `resolveSkin` keeps a thin adapter
that adds Arena-only `season` and `skillIds`; starter-pack hydration uses the SDK
universe loader/pools. The SDK IDL was synchronized before the migration.

Keep the shims until downstream app imports can move to package subpaths without
a breaking cleanup pass.

This SDK was **copied** out of `ekza-arena-web` (not moved) so that active
parallel work on the app wasn't disrupted. The code now lives in two places.
This plan re-points the app at the package so there's one source of truth.

The migration pass described below is retained as the implementation record.

## Prereq

Publish or link the package: `npm publish` (or `npm link` / a workspace/file:
dependency during development), then in `ekza-arena-web`:

```sh
npm install @ekza/stellar-sdk
```

## File-by-file (arena-web module → SDK)

| ekza-arena-web module | Action | SDK replacement |
|---|---|---|
| `src/domain/ekza/affix.ts` | replace body with re-export | `export * from "@ekza/stellar-sdk"` (affix names) |
| `src/lib/chain/resolveSkin.ts` | re-export | `resolveSkin`, `chainAssetToModifier`, … from `@ekza/stellar-sdk` |
| `src/lib/chain/arenaRegistry.ts` | re-export decoders + client | `@ekza/stellar-sdk` chain module |
| `src/lib/chain/borsh.ts` | re-export | `BorshReader`, `bs58Encode/Decode`, `base64Decode` |
| `src/lib/chain/web3/programAccounts.ts` | re-export PDAs + `fetchEquippedSet` | `@ekza/stellar-sdk/web3` |
| `src/lib/chain/buildItemMetadata.ts` | re-export | `@ekza/stellar-sdk` metadata module |
| `src/lib/chain/ipfsClient.ts` | re-export gateway utils | `@ekza/stellar-sdk` assets module |
| `src/domain/ekza/content/starterPack.ts` | keep app-specific bits; use SDK `manifestSkinPools`/`pickSkin`/`loadUniverseManifest` for the manifest layer | universe module |

Keep thin shim files (`export * from "@ekza/stellar-sdk"`) at the old paths at
first so no import sites in components need touching. Delete the shims in a
later cleanup once imports are migrated to the package name.

## Watch-outs

- **Golden vectors must not move.** After swapping `affix.ts`, run the arena-web
  affix test — the SDK ships the same golden-vector suite, so any drift fails
  loudly in both repos.
- **Game-only types stay in the app.** Combat (`BattleResult`, `resolveBattle`),
  the reducer, and content archetypes (`avatars.ts`, `modifiers.ts`) are
  game-specific and do **not** belong in the SDK. Only the asset-level subset was
  extracted.
- **The server-battle API route** (`src/app/api/battle`) imports the combat
  engine — leave it on the app's local combat module, not the SDK.
- **Program IDs.** The SDK's `DEFAULT_ARENA_PROGRAM_ID` / `ARENA_PROGRAM_ID` must
  match the app's deployed program; expose an override if devnet/localnet differ.
