/**
 * The cross-world BRIDGE contract: one normalized, render-ready shape that any
 * web app can consume — regardless of whether the asset was published as an
 * on-chain Arena release (Stellar → Arena registry) or shipped in a curated
 * universe manifest.
 *
 * This is the strategic core of the SDK: "a character created on Stellar shows
 * up in your app". Both source paths (`stellar-onchain` and `manifest`) fold
 * onto {@link BridgedCharacter} / {@link BridgedItem} so a renderer never has to
 * branch on provenance.
 */

import type { ItemSkinSource, Slot, Stats, StatsDelta } from "../types";

/** Where a bridged asset came from. */
export type BridgedSource = "stellar-onchain" | "manifest";

/**
 * The audit trail that lets an app trace a rendered asset back to its origin —
 * the Stellar release, the on-chain Arena asset PDA, and/or the manifest
 * universe it was curated in.
 */
export type BridgedProvenance = {
  /** Universe slug (manifest) or on-chain universe label. */
  universe: string;
  /** Which loader produced this asset. */
  source: BridgedSource;
  /** Stellar release account, when known (on-chain publish origin). */
  release?: string;
  /**
   * The Stellar asset pubkey backing the skin (present when the skin is a
   * `StellarAsset` ref) — the literal cross-world handle.
   */
  assetPubkey?: string;
  /** The on-chain `ArenaAssetData` PDA (on-chain path only). */
  arenaAssetPubkey?: string;
};

/**
 * The decoupled cosmetic skin (looks only — zero balance impact). Mirrors the
 * SDK `ItemSkin` but trimmed to the fields a renderer needs.
 */
export type BridgedSkin = {
  /** Ready-to-paint image URL (IPFS gateway, Stellar art, or builtin path). */
  image: string;
  /** Optional renderable GLB/VRM URL for 3D-capable lenses. */
  modelUrl?: string;
  /** Skin source class. */
  source: ItemSkinSource;
  /** The underlying ref: Stellar asset pubkey, IPFS CID, or builtin id/path. */
  ref: string;
  /** Human label for the skin. */
  label?: string;
};

/** Fields shared by every bridged asset. */
export type BridgedAssetBase = {
  id: string;
  name: string;
  faction?: string;
  rarity?: string;
  skin: BridgedSkin;
  provenance: BridgedProvenance;
};

/**
 * A playable character / avatar, normalized from either a manifest avatar
 * entry or an on-chain `ArenaAssetData` with `cardKind: "Avatar"`.
 */
export type BridgedCharacter = BridgedAssetBase & {
  kind: "avatar";
  /** Bitmask of equip slots the avatar exposes (on-chain avatars). */
  slotMask?: number;
  /** On-chain archetype id, when published. */
  archetypeId?: string;
  /** Ability ids carried into Arena, when published. */
  skillIds?: string[];
};

/**
 * A wearable / modifier item, normalized from either a manifest modifier entry
 * or an on-chain `ArenaAssetData` with `cardKind: "Modifier"`.
 */
export type BridgedItem = BridgedAssetBase & {
  kind: "item";
  /** Equip slot (Weapon, Head, Body, …). */
  slot?: Slot;
  /** Damage/affinity element, when present (never "None"). */
  element?: string;
  /** Stat delta the item applies when equipped. */
  statsDelta?: StatsDelta;
  /** On-chain rolled base stats, when published. */
  baseStats?: Stats;
  /** On-chain archetype id, when published. */
  archetypeId?: string;
};

/** Either kind of bridged asset. The union a renderer switches on via `kind`. */
export type BridgedAsset = BridgedCharacter | BridgedItem;

/** Type guard: is this bridged asset a character/avatar? */
export function isBridgedCharacter(
  asset: BridgedAsset
): asset is BridgedCharacter {
  return asset.kind === "avatar";
}

/** Type guard: is this bridged asset an item/modifier? */
export function isBridgedItem(asset: BridgedAsset): asset is BridgedItem {
  return asset.kind === "item";
}

/** Split a mixed bridged list into its characters and items. */
export function splitBridged(assets: BridgedAsset[]): {
  characters: BridgedCharacter[];
  items: BridgedItem[];
} {
  const characters: BridgedCharacter[] = [];
  const items: BridgedItem[] = [];
  for (const asset of assets) {
    if (asset.kind === "avatar") characters.push(asset);
    else items.push(asset);
  }
  return { characters, items };
}
