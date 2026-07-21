/**
 * Universe skin pools: turn manifest entries into `ItemSkin`s grouped by affix
 * base type, and pick one deterministically per mint index — so the same mint
 * always re-renders with the same look (mirrors the loot-seed rule).
 */

import type { ItemSkin, Slot } from "../types";
import { splitmix64, type AffixBaseType } from "../affix";
import { ipfsUrl } from "../assets/ipfs";
import {
  resolveManifestAsset,
  type UniverseManifest,
  type UniverseModifierEntry,
} from "./manifest";

/** Equip slot → the item class (affix base type) allowed to sit in it. */
export const BASE_TYPE_BY_SLOT: Record<Slot, AffixBaseType> = {
  Weapon: "Weapon",
  Head: "Head",
  Body: "Armor",
  Gloves: "Armor",
  Boots: "Armor",
  Amulet: "Charm",
  Ring: "Charm",
};

export type ManifestSkinOptions = {
  /** Manifest URL used to resolve relative art paths. */
  manifestUrl?: string;
  /** IPFS gateway base for `ipfsHash` art (default `https://ipfs.io/ipfs/`). */
  ipfsGateway?: string;
};

/**
 * Build an `ItemSkin` from a manifest modifier entry. On-chain fields upgrade
 * the source: `stellarAddress` → StellarAsset, else `ipfsHash` → Ipfs, else a
 * Builtin skin pointing at the manifest icon art. The rendered image always
 * prefers the pack's own icon art when present.
 */
export function skinFromManifestEntry(
  entry: UniverseModifierEntry,
  options: ManifestSkinOptions = {}
): ItemSkin {
  const icon = resolveManifestAsset(entry.icon, options.manifestUrl);
  if (entry.stellarAddress) {
    return {
      source: "StellarAsset",
      ref: entry.stellarAddress,
      label: entry.name,
      image: icon || (entry.ipfsHash ? ipfsUrl(entry.ipfsHash, options.ipfsGateway) : ""),
    };
  }
  if (entry.ipfsHash) {
    return {
      source: "Ipfs",
      ref: entry.ipfsHash,
      label: entry.name,
      image: icon || ipfsUrl(entry.ipfsHash, options.ipfsGateway),
    };
  }
  return { source: "Builtin", ref: entry.id, label: entry.name, image: icon };
}

/**
 * Group every manifest modifier into per-base-type skin pools
 * (Weapon / Head / Armor / Charm) via its equip slot. Entries with unknown
 * slots are skipped.
 */
export function manifestSkinPools(
  manifest: UniverseManifest,
  options: ManifestSkinOptions = {}
): Record<AffixBaseType, ItemSkin[]> {
  const pools: Record<AffixBaseType, ItemSkin[]> = {
    Weapon: [],
    Head: [],
    Armor: [],
    Charm: [],
  };
  for (const entry of manifest.modifiers) {
    const baseType = BASE_TYPE_BY_SLOT[entry.slot];
    if (!baseType) continue;
    pools[baseType].push(skinFromManifestEntry(entry, options));
  }
  return pools;
}

/** The historical starter-pack salt ("wotori" in ASCII). */
export const DEFAULT_SKIN_SALT = 0x776f_746f_7269n;

/**
 * Deterministically pick a skin from a pool for a mint index. Same
 * `(pool, index, salt)` → same skin, forever. Returns undefined on an empty
 * pool.
 */
export function pickSkin(
  pool: readonly ItemSkin[],
  index: number,
  salt: bigint = DEFAULT_SKIN_SALT
): ItemSkin | undefined {
  if (pool.length === 0) return undefined;
  const pick = Number(splitmix64(salt ^ BigInt(index)).value % BigInt(pool.length));
  return pool[pick];
}
