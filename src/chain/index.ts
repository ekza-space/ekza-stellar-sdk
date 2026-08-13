/**
 * Read-only chain layer: the arena registry client, hand-rolled Borsh
 * decoders, and offline-safe convenience loaders. Zero dependencies — raw
 * JSON-RPC over fetch. (Write-path PDAs + `fetchEquippedSet` live in the
 * `@ekza/stellar-sdk/web3` subpath, which peer-depends on @solana/web3.js.)
 */

import type { ItemCard } from "../types";
import {
  createArenaRegistryClient,
  type ArenaRegistryConfig,
} from "./arenaRegistry";
import {
  chainAssetToModifier,
  ownedItemToModifier,
  type ResolveSkinOptions,
} from "../assets/resolveSkin";

export * from "./arenaRegistry";
export { BorshReader, base64Decode, bs58Decode, bs58Encode } from "./borsh";

/**
 * Fetch all `ArenaAssetData` accounts and fold them into renderable inventory
 * cards (Stellar/IPFS skin over deterministically-rolled stats). Resolves to
 * `[]` when the chain read is not configured, when the RPC is unreachable, or
 * when no assets exist — so callers can wire this in unconditionally and stay
 * offline-safe.
 */
export async function loadArenaSkinItems(
  owner: string,
  config: ArenaRegistryConfig = {},
  skinOptions: ResolveSkinOptions = {}
): Promise<ItemCard[]> {
  const client = createArenaRegistryClient(config);
  if (!client.enabled) return [];
  try {
    const assets = await client.fetchArenaAssets();
    // §7 fix: fold ONLY Modifier cards into the item bag. Avatar cards carry a
    // fighter's combat identity and must NOT become gear — route them through
    // `chainAssetToFighter` instead (a separate roster).
    return assets
      .filter((entry) => entry.data.cardKind === "Modifier")
      .map((entry) => chainAssetToModifier(entry.data, owner, skinOptions));
  } catch {
    // Degrade silently: a missing/unreachable chain must never break the UI.
    return [];
  }
}

/**
 * Fetch the Arena item NFTs a `wallet` CURRENTLY holds and fold them into
 * renderable `ItemCard`s keyed by their NFT mint. Ownership is resolved from
 * the live token holder of each `mint`, never from `minter`. Resolves to `[]`
 * offline / when the chain read is disabled.
 */
export async function loadOwnedArenaItems(
  wallet: string,
  config: ArenaRegistryConfig = {},
  skinOptions: ResolveSkinOptions = {}
): Promise<ItemCard[]> {
  const client = createArenaRegistryClient(config);
  if (!client.enabled) return [];
  try {
    const owned = await client.fetchOwnedArenaItems(wallet);
    return owned.map((entry) => ownedItemToModifier(entry, skinOptions));
  } catch {
    return [];
  }
}
