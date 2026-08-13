/**
 * Asset-level domain types shared by every Ekza universe app.
 *
 * These are deliberately the ASSET subset of the Ekza Arena domain: stats,
 * slots, rarity, skins, and the rolled-item card. Game-specific concerns
 * (combat, battle logs, avatar archetypes, skills) stay in the consuming app.
 */

import type { AffixBaseType, RolledAffix } from "./affix";

export type Stats = {
  hp: number;
  attack: number;
  armor: number;
  speed: number;
};

export type StatsDelta = Stats;

/**
 * Skin ≠ stats. A skin only drives looks; it carries zero balance impact.
 * It is sourced as a built-in art asset, an IPFS hash, or a Stellar asset
 * pubkey, and can wear any rolled stat-block.
 */
export type ItemSkinSource = "Builtin" | "Ipfs" | "StellarAsset";

export type ItemSkin = {
  source: ItemSkinSource;
  /** Builtin art path, IPFS hash, or Stellar asset pubkey. */
  ref: string;
  /** Display name of the skin (independent of the rolled stats). */
  label: string;
  /** Resolved image URL used by the renderer. */
  image: string;
};

export const RARITIES = [
  "Common",
  "Rare",
  "Epic",
  "Legendary",
  "Mythic",
] as const;
export type Rarity = (typeof RARITIES)[number];

export const ELEMENTS = ["Fire", "Ice", "Poison"] as const;
export type Element = (typeof ELEMENTS)[number];

export const EQUIPMENT_SLOTS = [
  "Weapon",
  "Head",
  "Body",
  "Gloves",
  "Boots",
  "Amulet",
  "Ring",
] as const;

export type Slot = (typeof EQUIPMENT_SLOTS)[number];

export const SLOT_LABELS: Record<Slot, string> = {
  Weapon: "Weapon",
  Head: "Helmet / Hat",
  Body: "Body",
  Gloves: "Gloves",
  Boots: "Boots",
  Amulet: "Amulet",
  Ring: "Ring",
};

/** A gem socket on an item. `kind`/`value` mirror the on-chain
 *  `Socket { kind: u8, value: i16 }`. Reserved now; filled by `socket_gem`. */
export type ItemSocket = { kind: number; value: number };

/**
 * A renderable, tradeable Ekza item: the rolled stat-block plus the decoupled
 * skin. This is the SDK-level card third-party apps render — the Ekza Arena
 * `ModifierCard` is this shape plus game-only fields (season, skills…).
 */
export type ItemCard = {
  archetypeId: string;
  name: string;
  description: string;
  lore: string;
  image: string;
  animationUrl?: string;
  collection: string;
  slot: Slot;
  rarity: Rarity;
  /** Folded stat delta derived from the rolled affix flats. */
  delta: StatsDelta;
  element?: Element;
  tags: string[];
  /** u64 seed (0x-hex) the item was rolled from; the verification handle. */
  seed?: string;
  /** Engine base type that drove the slot/stat role (skin is separate). */
  baseType?: AffixBaseType;
  /** Rolled tier (scales affix magnitudes). */
  tier?: number;
  /** Rolled affixes; `delta` above is the derived fold of their flats. */
  affixes?: RolledAffix[];
  /** Decoupled skin (looks only — zero balance impact). */
  skin?: ItemSkin;
  /** Sharpening level (`sharpen_item`). 0 on every fresh mint. */
  enhanceLevel?: number;
  /** Gem sockets (`socket_gem`). Empty on every fresh mint, MAX 3. */
  sockets?: ItemSocket[];
  /** NFT mint (base58) for chain-backed items, or a synthetic local id. */
  mint: string;
  /** Current holder wallet (resolved live for chain-backed items). */
  owner: string;
};

/**
 * A renderable PLAYABLE FIGHTER card folded from an on-chain
 * `ArenaAssetData { card_kind: Avatar }` (Phase 2+). Unlike `ItemCard`, its
 * stats are read DIRECTLY from the card (`base_stats`/`stat_delta`/`skill_ids`)
 * — never re-rolled from item affixes. The consuming app widens this into its
 * own game `AvatarCard`. See `chainAssetToFighter`.
 */
export type FighterCard = {
  archetypeId: string;
  name: string;
  image: string;
  collection: string;
  baseStats: Stats;
  statDelta: StatsDelta;
  skillIds: string[];
  rarity: Rarity;
  element?: Element;
  slots: Slot[];
  /** Decoupled skin (looks only). */
  skin?: ItemSkin;
  /** The card identity (on-chain `ArenaAssetData` pubkey / archetype). */
  mint: string;
  /** Current holder wallet. */
  owner: string;
};
