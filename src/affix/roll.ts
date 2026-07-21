/**
 * Deterministic, seed-driven affix generator — v2 "Inventory Hero" (spec §10).
 *
 * This is the TypeScript mirror of the on-chain Rust roll (`affix.rs`, the
 * CANON). It MUST stay byte-identical to the Rust implementation: same PRNG
 * (splitmix64), same pinned tables (ids / order / lo / hi / weight) and — above
 * all — the same RNG-draw ORDER. All 64-bit math is done with BigInt and an
 * explicit `& U64_MASK` to reproduce Rust `wrapping_*` semantics.
 *
 * ## v2 dotune summary (spec §10)
 * Category decides WHICH stat, rarity/tier decide HOW MUCH:
 *   - 3 core stats — HP · ATK · DEF (DEF == the legacy `armor`). SPD is a minor
 *     secondary affix only, never a primary axis.
 *   - Every drop gets a GUARANTEED primary affix chosen by `base_type`
 *     (Weapon→FlatAtk, Armor→FlatArmor/DEF, Head→FlatHp, Charm→wildcard pick
 *     from the SECONDARY pool).
 *   - Rarity gates how many SECONDARY ("spicy") affixes pile on top
 *     (Common 0 / Rare 1 / Epic 2 / Legendary 3 / Mythic 4).
 *
 * ## v4 update (spec §12.2): commit-reveal RNG + the Mythic 1/1000 god-roll.
 * The rarity ladder grows to 5 (…Legendary, Mythic). Weights become
 * `[600,280,90,29,1]` (sum 1000 ⇒ Mythic = 0.1%), tiers `[1..5]`, secondary
 * counts `[0..4]`, `MAX_AFFIXES = 5`. The PRNG + draw ORDER are UNCHANGED — only
 * the pinned tables grow — so the golden-vector seed still rolls Common.
 *
 * ## RNG-draw ORDER (CONTRACT — must consume `next()` identically to Rust)
 * 1. `weighted_pick(RARITY_WEIGHTS)`                      -> 1 next() draw
 * 2. `tier = TIER_BY_RARITY[rarity]`                      -> no draw
 * 3. PRIMARY affix:
 *      - Weapon/Armor/Head: kind fixed by base_type       -> no draw
 *      - Charm:             `weighted_pick(SECONDARY)`     -> 1 next() draw
 *      - value: `roll_range(lo*tier, hi*tier)`            -> 1 next() draw
 * 4. `secondary_count = SECONDARY_COUNT_BY_RARITY[rarity]`-> no draw
 * 5. for each secondary slot: up to 4 attempts, each a
 *    `weighted_pick(SECONDARY)` (1 next() per attempt), take the first kind not
 *    already rolled (dedup vs ALL incl primary); on success
 *    `roll_range(lo*tier, hi*tier)` (1 next()); 4 dups in a row => skip the slot.
 * 6. `element` = first affix carrying an element, else None  (no draw)
 *
 * The golden-vector test (`test/affix.test.ts`) binds this file to the
 * Rust side: both roll `seed = 0x123456789ABCDEF0`, `base_type = Weapon` and
 * must produce the same `{ rarity, tier, affixes }`.
 */

// ---------------------------------------------------------------------------
// Domain enums (index === on-chain id, order is part of the contract)
// ---------------------------------------------------------------------------

/** Base type ids: Weapon=0, Head=1, Armor=2, Charm=3. */
export const AFFIX_BASE_TYPES = ["Weapon", "Head", "Armor", "Charm"] as const;
export type AffixBaseType = (typeof AFFIX_BASE_TYPES)[number];

/**
 * Rarity ids (ROLL order — part of the contract): Common=0, Rare=1, Epic=2,
 * Legendary=3, Mythic=4 (spec §12.2, the ~1/1000 god-roll tier). NOTE this is
 * the roll-table order, NOT the on-chain `ArenaRarity` enum *variant* order (the
 * Rust side maps roll-id → enum variant; see `arenaRegistry.ts`).
 */
export const AFFIX_RARITIES = [
  "Common",
  "Rare",
  "Epic",
  "Legendary",
  "Mythic",
] as const;
export type AffixRarity = (typeof AFFIX_RARITIES)[number];

/** Element ids: None=0, Fire=1, Ice=2, Poison=3. */
export const AFFIX_ELEMENTS = ["Fire", "Ice", "Poison"] as const;
export type AffixElement = (typeof AFFIX_ELEMENTS)[number];

/**
 * Affix kind ids (order is part of the contract):
 * FlatHp=0, FlatAtk=1, FlatArmor=2 (DEF), FlatSpeed=3, ElementFire=4,
 * ElementIce=5, ElementPoison=6, Lifesteal=7, Crit=8.
 */
export const AFFIX_KINDS = [
  "FlatHp",
  "FlatAtk",
  "FlatArmor",
  "FlatSpeed",
  "ElementFire",
  "ElementIce",
  "ElementPoison",
  "Lifesteal",
  "Crit",
] as const;
export type AffixKind = (typeof AFFIX_KINDS)[number];

/** Numeric id (== array index / on-chain u8) for an affix kind. */
export function affixKindId(kind: AffixKind): number {
  return AFFIX_KINDS.indexOf(kind);
}

/** Human-readable labels (UI / metadata). */
export const AFFIX_KIND_LABELS: Record<AffixKind, string> = {
  FlatHp: "Flat HP",
  FlatAtk: "Flat Attack",
  FlatArmor: "Flat Armor",
  FlatSpeed: "Flat Speed",
  ElementFire: "Fire Damage",
  ElementIce: "Ice Damage",
  ElementPoison: "Poison Damage",
  Lifesteal: "Lifesteal",
  Crit: "Crit",
};

export type Range = { lo: number; hi: number };

export type RolledAffix = {
  kind: AffixKind;
  label: string;
  value: number;
  element?: AffixElement;
};

export type RolledItem = {
  /** The u64 seed, serialized as a 0x-prefixed lowercase hex string. */
  seed: string;
  baseType: AffixBaseType;
  rarity: AffixRarity;
  tier: number;
  affixes: RolledAffix[];
  element?: AffixElement;
};

// ---------------------------------------------------------------------------
// PINNED TABLES (THE CANON — copied byte-identically from `affix.rs`)
// ---------------------------------------------------------------------------

/**
 * RARITY_TABLE (v4, spec §12.2): Common 600 | Rare 280 | Epic 90 | Legendary 29
 * | Mythic 1 — sum 1000, so Mythic = 0.1% = 1/1000.
 */
export const RARITY_WEIGHTS: readonly number[] = [600, 280, 90, 29, 1];

/**
 * TIER_BY_RARITY (by rarity id, v4): Common 1 | Rare 2 | Epic 3 | Legendary 4 |
 * Mythic 5. Mythic's tier-5 primary (×5 range) gives outsized stats.
 */
export const TIER_BY_RARITY: readonly number[] = [1, 2, 3, 4, 5];

/**
 * SECONDARY_COUNT_BY_RARITY (by rarity id, v4): Common 0 | Rare 1 | Epic 2 |
 * Legendary 3 | Mythic 4.
 */
export const SECONDARY_COUNT_BY_RARITY: readonly number[] = [0, 1, 2, 3, 4];

/** Max affixes an item may carry = 1 primary + up to 4 secondary (Mythic). */
export const MAX_AFFIXES = 5;

/**
 * PRIMARY_RANGE — guaranteed primary affix value ranges per kind. HP rolls
 * bigger than ATK/DEF (HP is a pool stat). value = roll_range(lo*tier, hi*tier).
 */
export const PRIMARY_RANGE: Partial<Record<AffixKind, Range>> = {
  FlatHp: { lo: 20, hi: 40 },
  FlatAtk: { lo: 8, hi: 16 },
  FlatArmor: { lo: 6, hi: 12 },
};

/** Guaranteed primary affix KIND by base_type. `null` => Charm wildcard. */
export function primaryKindFor(baseType: AffixBaseType): AffixKind | null {
  switch (baseType) {
    case "Weapon":
      return "FlatAtk";
    case "Armor":
      return "FlatArmor";
    case "Head":
      return "FlatHp";
    case "Charm":
      return null; // wildcard
    default:
      return "FlatHp";
  }
}

export type SecondaryDef = {
  kind: AffixKind;
  label: string;
  weight: number;
  lo: number;
  hi: number;
  element?: AffixElement;
};

/**
 * SECONDARY pool (the "spicy" affixes). lo/hi ARE the SECONDARY_RANGE for that
 * kind; value = roll_range(lo*tier, hi*tier). Elements use lo == hi so the value
 * is fixed per-tier ("fixed for elements") while still consuming exactly one
 * `next()` draw — keeping the RNG-draw order uniform with the flats. Byte-
 * identical with `affix.rs` (same order, weight, lo/hi, element).
 */
export const SECONDARY: readonly SecondaryDef[] = [
  { kind: "FlatSpeed", label: "Flat Speed", weight: 24, lo: 1, hi: 3 },
  { kind: "ElementFire", label: "Fire Damage", weight: 14, lo: 5, hi: 5, element: "Fire" },
  { kind: "ElementIce", label: "Ice Damage", weight: 14, lo: 5, hi: 5, element: "Ice" },
  { kind: "ElementPoison", label: "Poison Damage", weight: 14, lo: 5, hi: 5, element: "Poison" },
  { kind: "Lifesteal", label: "Lifesteal", weight: 12, lo: 1, hi: 3 },
  { kind: "Crit", label: "Crit", weight: 10, lo: 2, hi: 4 },
];

/** Pinned weights of the SECONDARY pool, in pool order (mirror of `SECONDARY`). */
export const SECONDARY_WEIGHTS: readonly number[] = [24, 14, 14, 14, 12, 10];

// ---------------------------------------------------------------------------
// PRNG (spec §4) — splitmix64 with explicit u64 masking. UNCHANGED from v1.
// ---------------------------------------------------------------------------

export const U64_MASK = 0xffffffffffffffffn;

const GOLDEN_GAMMA = 0x9e3779b97f4a7c15n;
const MIX_A = 0xbf58476d1ce4e5b9n;
const MIX_B = 0x94d049bb133111ebn;

/**
 * One splitmix64 step. Mirrors Rust `fn next(state: &mut u64) -> u64`.
 * Returns the produced value and the advanced state.
 */
export function splitmix64(state: bigint): { value: bigint; next: bigint } {
  const advanced = (state + GOLDEN_GAMMA) & U64_MASK;
  let z = advanced;
  z = ((z ^ (z >> 30n)) * MIX_A) & U64_MASK;
  z = ((z ^ (z >> 27n)) * MIX_B) & U64_MASK;
  z = (z ^ (z >> 31n)) & U64_MASK;
  return { value: z, next: advanced };
}

/** Mutable cursor threading the splitmix64 state across the roll. */
class AffixRng {
  state: bigint;

  constructor(seed: bigint) {
    this.state = seed & U64_MASK;
  }

  next(): bigint {
    const { value, next } = splitmix64(this.state);
    this.state = next;
    return value;
  }

  /**
   * `lo + next() % (hi - lo + 1)` (hi inclusive). ALWAYS consumes exactly one
   * draw — even when `lo == hi` (fixed elements) — to stay in lockstep with the
   * Rust `roll_range` stream.
   */
  rollRange(lo: number, hi: number): number {
    const span = BigInt(hi - lo + 1);
    return lo + Number(this.next() % span);
  }
}

/**
 * Weighted index pick: `roll = next % sum(weights)`, then walk buckets.
 * Mirrors Rust `weighted_pick` exactly (decrement style).
 */
function weightedPickIndex(rng: AffixRng, weights: readonly number[]): number {
  const total = weights.reduce((sum, w) => sum + w, 0);
  let roll = Number(rng.next() % BigInt(total));
  for (let i = 0; i < weights.length; i += 1) {
    if (roll < weights[i]) return i;
    roll -= weights[i];
  }
  return weights.length - 1;
}

function toSeedHex(seed: bigint): string {
  return `0x${(seed & U64_MASK).toString(16).padStart(16, "0")}`;
}

function affixFromDef(def: SecondaryDef, value: number): RolledAffix {
  return {
    kind: def.kind,
    label: def.label,
    value,
    ...(def.element ? { element: def.element } : {}),
  };
}

// ---------------------------------------------------------------------------
// Roll (spec §10.3) — order is part of the contract.
// ---------------------------------------------------------------------------

export function rollItem(seed: bigint, baseType: AffixBaseType): RolledItem {
  const rng = new AffixRng(seed);

  // 1. rarity
  const rarityId = weightedPickIndex(rng, RARITY_WEIGHTS);
  const rarity = AFFIX_RARITIES[rarityId];
  // 2. tier (deterministic, no jitter)
  const tier = TIER_BY_RARITY[rarityId];

  const affixes: RolledAffix[] = [];
  const usedKinds = new Set<AffixKind>();

  // 3. GUARANTEED primary affix (spec §10.2).
  const primaryKind = primaryKindFor(baseType);
  if (primaryKind) {
    // Weapon/Armor/Head: kind fixed, value from PRIMARY_RANGE.
    const range = PRIMARY_RANGE[primaryKind] ?? { lo: 1, hi: 1 };
    const value = rng.rollRange(range.lo * tier, range.hi * tier);
    affixes.push({
      kind: primaryKind,
      label: AFFIX_KIND_LABELS[primaryKind],
      value,
    });
    usedKinds.add(primaryKind);
  } else {
    // Charm wildcard: weighted_pick from the SECONDARY pool, value from that def.
    const idx = weightedPickIndex(rng, SECONDARY_WEIGHTS);
    const def = SECONDARY[idx];
    const value = rng.rollRange(def.lo * tier, def.hi * tier);
    affixes.push(affixFromDef(def, value));
    usedKinds.add(def.kind);
  }

  // 4. secondary count by rarity
  const secondaryCount = SECONDARY_COUNT_BY_RARITY[rarityId];

  // 5. SECONDARY affixes, dedup against ALL already-rolled kinds (incl primary).
  //    1 initial attempt + up to 3 re-rolls = 4 attempts total, else skip.
  for (let i = 0; i < secondaryCount; i += 1) {
    let chosen: SecondaryDef | null = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const idx = weightedPickIndex(rng, SECONDARY_WEIGHTS);
      const def = SECONDARY[idx];
      if (!usedKinds.has(def.kind)) {
        chosen = def;
        break;
      }
    }
    if (chosen) {
      const value = rng.rollRange(chosen.lo * tier, chosen.hi * tier);
      affixes.push(affixFromDef(chosen, value));
      usedKinds.add(chosen.kind);
    }
    // else: dedup exhausted -> skip this slot
  }

  // 6. element = first affix carrying one, else none
  const element = affixes.find((affix) => affix.element)?.element;

  return {
    seed: toSeedHex(seed),
    baseType,
    rarity,
    tier,
    affixes,
    ...(element ? { element } : {}),
  };
}
