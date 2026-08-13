/**
 * Skin resolver: map an on-chain `ItemSkin` ref to a renderable image/glb URL
 * a UI can paint. Skin ≠ stats — this only touches looks.
 *
 *  - `Ipfs(cid)`         → IPFS gateway URL (arg or `EKZA_IPFS_GATEWAY` env).
 *  - `StellarAsset(pk)`  → resolved via the Stellar asset's metadata image when
 *                          a resolver is supplied/reachable, else a placeholder
 *                          + the pubkey label (graceful, offline-safe).
 *  - `Builtin(id)`       → builtin art table (injectable per app).
 *
 * A fetched chain asset is folded into an `ItemCard` so its STATS stay
 * deterministically rolled (`universe/loot.ts`) while the SKIN rides along
 * separately — the skin/stat decoupling the whole system is built on.
 */

import type { Element, FighterCard, ItemCard, ItemSkin, Slot } from "../types";
import { EQUIPMENT_SLOTS } from "../types";
import { rollItem, type AffixBaseType } from "../affix";
import {
  BUILTIN_SKINS,
  baseTypeForIndex,
  deriveLootSeed,
  modifierFromRoll,
} from "../universe/loot";
import { ipfsGatewayBase, normalizeCid } from "./ipfs";
import type {
  ArenaAssetData,
  ArenaItem,
  ChainItemSkin,
  OwnedArenaItem,
} from "../chain/arenaRegistry";

export { DEFAULT_IPFS_GATEWAY } from "./ipfs";

/** Neutral inline-SVG placeholder used when a Stellar skin image can't be
 *  resolved offline (override via `ResolveSkinOptions.stellarPlaceholder`). */
export const STELLAR_SKIN_PLACEHOLDER =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
      '<rect width="64" height="64" rx="8" fill="#1b1e2b"/>' +
      '<circle cx="32" cy="26" r="10" fill="none" stroke="#8b93b5" stroke-width="2"/>' +
      '<path d="M14 52c4-10 12-14 18-14s14 4 18 14" fill="none" stroke="#8b93b5" stroke-width="2"/>' +
      "</svg>"
  );

/** Builtin id → base type (matches the on-chain `Builtin(u8)` convention). */
const BUILTIN_BASE_TYPE_BY_ID: readonly AffixBaseType[] = [
  "Weapon",
  "Head",
  "Armor",
  "Charm",
];

export type ResolveSkinOptions = {
  /** IPFS gateway base (defaults to env / `DEFAULT_IPFS_GATEWAY`). */
  ipfsGateway?: string;
  /**
   * Optional Stellar resolver: given the asset pubkey, return an image URL
   * (e.g. derived from the Stellar account's `metadata_hash`). When it returns
   * undefined we fall back to the placeholder. Kept injectable so unit tests
   * and the offline path never hit the network.
   */
  resolveStellarImage?: (assetPubkey: string) => string | undefined;
  /** Builtin art table for `Builtin(id)` skins (default `BUILTIN_SKINS`). */
  builtinSkins?: Record<AffixBaseType, ItemSkin>;
  /** Placeholder image for unresolvable Stellar skins. */
  stellarPlaceholder?: string;
  /** Collection name stamped on folded cards. */
  collection?: string;
};

function shortPubkey(value: string): string {
  return value.length > 10 ? `${value.slice(0, 4)}…${value.slice(-4)}` : value;
}

/**
 * Resolve an on-chain `ItemSkin` ref to the renderable `ItemSkin` (looks
 * only). Pure and network-free unless a `resolveStellarImage` callback
 * chooses to do I/O — the resolver itself never fetches.
 */
export function resolveSkin(
  skin: ChainItemSkin,
  baseType: AffixBaseType,
  options: ResolveSkinOptions = {}
): ItemSkin {
  switch (skin.kind) {
    case "Ipfs": {
      const cid = normalizeCid(skin.cid);
      const image = `${ipfsGatewayBase(options.ipfsGateway)}${cid}`;
      return {
        source: "Ipfs",
        ref: skin.cid,
        label: `IPFS ${shortPubkey(cid)}`,
        image,
      };
    }
    case "StellarAsset": {
      const resolved = options.resolveStellarImage?.(skin.asset);
      return {
        source: "StellarAsset",
        ref: skin.asset,
        label: `Stellar ${shortPubkey(skin.asset)}`,
        image: resolved ?? options.stellarPlaceholder ?? STELLAR_SKIN_PLACEHOLDER,
      };
    }
    case "Builtin": {
      const builtins = options.builtinSkins ?? BUILTIN_SKINS;
      const bt =
        BUILTIN_BASE_TYPE_BY_ID[skin.id % BUILTIN_BASE_TYPE_BY_ID.length] ??
        baseType;
      return builtins[bt];
    }
  }
}

/**
 * Fold a fetched `ArenaAssetData` into an `ItemCard`: stats are LOCALLY
 * rolled from the asset index (reusing `universe/loot.ts`), and the resolved
 * `skin_ref` is attached as the separate, cosmetic skin — a Stellar-authored
 * asset wearing locally-balanced stats.
 */
export function chainAssetToModifier(
  asset: ArenaAssetData,
  owner: string,
  options: ResolveSkinOptions = {}
): ItemCard {
  const index = Number(asset.index);
  const baseType = baseTypeForIndex(index);
  const seed = deriveLootSeed(index);
  const rolled = rollItem(seed, baseType);
  const skin = resolveSkin(asset.skinRef, baseType, options);
  return modifierFromRoll(owner, index, rolled, skin, {
    collection: options.collection,
  });
}

/**
 * Fold a fetched `ArenaAssetData { card_kind: Avatar }` into a renderable
 * `FighterCard` (§7). Unlike `chainAssetToModifier`, this reads the avatar's
 * combat identity DIRECTLY from the card — `base_stats`, `stat_delta`,
 * `skill_ids`, `rarity`, `element` — and never re-rolls item affixes. The skin
 * rides along separately (looks only).
 *
 * Callers MUST gate on `cardKind === "Avatar"` before calling this (and, in
 * turn, only fold `cardKind === "Modifier"` cards through `chainAssetToModifier`)
 * so avatars never mis-surface as gear and gear never mis-surfaces as fighters.
 */
export function chainAssetToFighter(
  asset: ArenaAssetData,
  owner: string,
  options: ResolveSkinOptions = {}
): FighterCard {
  // Skin base type is cosmetic for avatars; Charm is the inert carrier slot.
  const skin = resolveSkin(asset.skinRef, "Charm", options);
  const element =
    asset.element === "None"
      ? undefined
      : (asset.element as unknown as Element);
  return {
    archetypeId: asset.archetypeId,
    name: asset.archetypeId || "Fighter",
    image: skin.image,
    collection: options.collection ?? "Ekza Arena",
    baseStats: { ...asset.baseStats },
    statDelta: { ...asset.statDelta },
    skillIds: [...asset.skillIds],
    rarity: asset.rarity as unknown as FighterCard["rarity"],
    ...(element ? { element } : {}),
    slots: [...EQUIPMENT_SLOTS] as Slot[],
    skin,
    mint: asset.archetypeId,
    owner,
  };
}

/**
 * Fold a decoded `ArenaItem` NFT into a renderable `ItemCard`.
 *
 * The item's stats live on-chain (`seed` + `base_type`); we re-derive them
 * with the same deterministic roll the program used (the roll contract
 * guarantees an identical `{rarity, tier, affixes}`). The card is then keyed
 * by the NFT `mint` (1:1 mint↔item) and owned by the CURRENT token holder —
 * NOT `minter`.
 */
export function chainItemToModifier(
  item: ArenaItem,
  owner: string,
  options: ResolveSkinOptions = {}
): ItemCard {
  const baseType = item.baseType as AffixBaseType;
  const rolled = rollItem(item.seed, baseType);
  const skin = resolveSkin(item.skinRef, baseType, options);
  const card = modifierFromRoll(owner, Number(item.index), rolled, skin, {
    collection: options.collection,
  });
  // Override identity with the real on-chain NFT mint + resolved holder.
  // Equip, scrap and marketplace links all key off this mint. Carry the
  // upgrade fields so the card surfaces enhance/sockets.
  return {
    ...card,
    mint: item.mint,
    owner,
    enhanceLevel: item.enhanceLevel,
    sockets: item.sockets,
  };
}

/** Convenience: map an `OwnedArenaItem` (item + resolved holder) to a card. */
export function ownedItemToModifier(
  owned: OwnedArenaItem,
  options: ResolveSkinOptions = {}
): ItemCard {
  return chainItemToModifier(owned.data, owned.owner ?? owned.data.minter, options);
}
