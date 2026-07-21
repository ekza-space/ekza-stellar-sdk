/**
 * Bridge between the pure affix roll (`affix/roll.ts`, byte-identical to the
 * on-chain Rust engine) and the renderable `ItemCard`. The rolled affix flats
 * are folded into a `StatsDelta`, while the skin is kept as a fully separate
 * field (skin ≠ stats).
 */

import type { Element, ItemCard, ItemSkin, Slot, StatsDelta } from "../types";
import {
  AFFIX_BASE_TYPES,
  rollItem,
  splitmix64,
  type AffixBaseType,
  type RolledAffix,
  type RolledItem,
} from "../affix";

const SLOT_BY_BASE_TYPE: Record<AffixBaseType, Slot> = {
  Weapon: "Weapon",
  Head: "Head",
  Armor: "Body",
  Charm: "Amulet",
};

/** Canonical equip slot for an item class (Weapon→Weapon … Charm→Amulet). */
export function slotForBaseType(baseType: AffixBaseType): Slot {
  return SLOT_BY_BASE_TYPE[baseType];
}

/** Default collection name stamped on rolled cards (override per universe). */
export const DEFAULT_COLLECTION = "Ekza Arena";

/**
 * Default builtin skins (looks only). These reference the Ekza Arena starter
 * art paths — apps ship their own art and either override this table (see
 * `resolveSkin`'s `builtinSkins` option) or use universe-manifest skin pools.
 */
export const BUILTIN_SKINS: Record<AffixBaseType, ItemSkin> = {
  Weapon: {
    source: "Builtin",
    ref: "/cards/copper_gladius.png",
    label: "Arena Blade",
    image: "/cards/copper_gladius.png",
  },
  Head: {
    source: "Builtin",
    ref: "/cards/copper_cap.png",
    label: "Arena Helm",
    image: "/cards/copper_cap.png",
  },
  Armor: {
    source: "Builtin",
    ref: "/cards/stone_plate_body.png",
    label: "Arena Plate",
    image: "/cards/stone_plate_body.png",
  },
  Charm: {
    source: "Builtin",
    ref: "/cards/moss_amulet.png",
    label: "Arena Charm",
    image: "/cards/moss_amulet.png",
  },
};

/** Fold affix flats into the 4-stat delta. Element/Lifesteal/Crit don't touch
 *  the base stats — they ride along as affix chips / the element field. */
export function affixesToDelta(affixes: RolledAffix[]): StatsDelta {
  const delta: StatsDelta = { hp: 0, attack: 0, armor: 0, speed: 0 };
  for (const affix of affixes) {
    if (affix.kind === "FlatHp") delta.hp += affix.value;
    else if (affix.kind === "FlatAtk") delta.attack += affix.value;
    else if (affix.kind === "FlatArmor") delta.armor += affix.value;
    else if (affix.kind === "FlatSpeed") delta.speed += affix.value;
  }
  return delta;
}

const RARITY_PREFIX: Record<RolledItem["rarity"], string> = {
  Common: "Worn",
  Rare: "Honed",
  Epic: "Resonant",
  Legendary: "Exalted",
  // Mythic = the 1/1000 god-roll tier.
  Mythic: "Godforged",
};

const BASE_TYPE_NOUN: Record<AffixBaseType, string> = {
  Weapon: "Edge",
  Head: "Crest",
  Armor: "Aegis",
  Charm: "Sigil",
};

function rolledItemName(rolled: RolledItem): string {
  const lead = rolled.affixes[0]?.label ?? RARITY_PREFIX[rolled.rarity];
  return `${RARITY_PREFIX[rolled.rarity]} ${lead} ${BASE_TYPE_NOUN[rolled.baseType]}`;
}

function affixSummary(rolled: RolledItem): string {
  if (!rolled.affixes.length) return "An unmarked drop.";
  return rolled.affixes
    .map((affix) => `${affix.label} +${affix.value}`)
    .join(", ");
}

/** Deterministically derive a u64 roll seed from a mint index (client-side
 *  stand-in for the on-chain slothash / commit-reveal entropy). */
export function deriveLootSeed(index: number, salt = 0x5eed_1234_abcd_ef01n): bigint {
  return splitmix64(salt ^ BigInt(index)).value;
}

/** Pick a base type deterministically from the mint index. */
export function baseTypeForIndex(index: number): AffixBaseType {
  return AFFIX_BASE_TYPES[
    Number(splitmix64(BigInt(index)).value % BigInt(AFFIX_BASE_TYPES.length))
  ];
}

export type ModifierFromRollOptions = {
  /** Collection name stamped on the card (default `DEFAULT_COLLECTION`). */
  collection?: string;
};

/** Fold a `RolledItem` + skin into a renderable `ItemCard`. */
export function modifierFromRoll(
  owner: string,
  id: number,
  rolled: RolledItem,
  skin: ItemSkin = BUILTIN_SKINS[rolled.baseType],
  options: ModifierFromRollOptions = {}
): ItemCard {
  const slot = slotForBaseType(rolled.baseType);
  const delta = affixesToDelta(rolled.affixes);
  const element = rolled.element as Element | undefined;

  return {
    archetypeId: `rolled_${rolled.baseType.toLowerCase()}`,
    name: rolledItemName(rolled),
    description: `${rolled.rarity} ${rolled.baseType} rolled on-seed. ${affixSummary(rolled)}`,
    lore: `Seed ${rolled.seed} — verifiable on-chain. Wearing the ${skin.label} skin.`,
    image: skin.image,
    collection: options.collection ?? DEFAULT_COLLECTION,
    slot,
    rarity: rolled.rarity,
    delta,
    ...(element ? { element } : {}),
    tags: [
      rolled.baseType.toLowerCase(),
      rolled.rarity.toLowerCase(),
      `tier-${rolled.tier}`,
      ...rolled.affixes.map((affix) => affix.kind.toLowerCase()),
    ],
    seed: rolled.seed,
    baseType: rolled.baseType,
    tier: rolled.tier,
    affixes: rolled.affixes,
    skin,
    mint: `LOOT-${rolled.baseType.toUpperCase()}-${String(id).padStart(4, "0")}`,
    owner,
  };
}

/** Roll + bridge in one step (client-side mint entry point). */
export function mintLootItem(
  owner: string,
  id: number,
  options: {
    seed?: bigint;
    baseType?: AffixBaseType;
    skin?: ItemSkin;
    collection?: string;
  } = {}
): ItemCard {
  const seed = options.seed ?? deriveLootSeed(id);
  const baseType = options.baseType ?? baseTypeForIndex(id);
  const rolled = rollItem(seed, baseType);
  return modifierFromRoll(owner, id, rolled, options.skin, {
    collection: options.collection,
  });
}
