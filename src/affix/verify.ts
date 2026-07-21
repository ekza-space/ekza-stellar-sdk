/**
 * Provably-fair verification helpers.
 *
 * An Ekza item's stats are a pure function of `(seed, base_type)`. Anyone —
 * a marketplace, an indexer, a suspicious player — can re-run the roll from
 * the published seed and compare it against what an NFT (or an on-chain
 * `ArenaItem` account) claims to carry. These helpers wrap that comparison.
 */

import {
  AFFIX_ELEMENTS,
  AFFIX_KINDS,
  U64_MASK,
  rollItem,
  type AffixBaseType,
  type AffixElement,
  type AffixKind,
  type RolledItem,
} from "./roll";

/** Parse a u64 seed from a bigint, decimal string, or 0x-prefixed hex string. */
export function parseSeed(seed: bigint | string | number): bigint {
  if (typeof seed === "bigint") return seed & U64_MASK;
  if (typeof seed === "number") return BigInt(seed) & U64_MASK;
  const trimmed = seed.trim();
  return BigInt(trimmed) & U64_MASK; // BigInt() handles 0x-prefixed hex too
}

/** Serialize a u64 seed as the canonical 0x-prefixed lowercase hex string. */
export function seedToHex(seed: bigint): string {
  return `0x${(seed & U64_MASK).toString(16).padStart(16, "0")}`;
}

/**
 * The claim being verified: what an item SAYS it rolled. Affix `element` may
 * be an element name, `"None"`, null, or absent — all treated as "no element".
 * Affix `kind` may be the string name or the numeric on-chain id.
 */
export type RollClaim = {
  rarity: string;
  tier: number;
  affixes: Array<{
    kind: AffixKind | number | string;
    value: number;
    element?: AffixElement | string | number | null;
  }>;
};

export type VerifyRollResult = {
  ok: boolean;
  /** What the engine actually rolls for this seed + base type. */
  actual: RolledItem;
  /** Human-readable mismatch descriptions (empty when `ok`). */
  mismatches: string[];
};

function normalizeKind(kind: AffixKind | number | string): string {
  if (typeof kind === "number") return AFFIX_KINDS[kind] ?? `#${kind}`;
  return kind;
}

function normalizeElement(
  element: AffixElement | string | number | null | undefined
): string | null {
  if (element === undefined || element === null) return null;
  if (typeof element === "number") {
    // On-chain element ids: 0 = None, then AFFIX_ELEMENTS order.
    return element === 0 ? null : (AFFIX_ELEMENTS[element - 1] ?? `#${element}`);
  }
  return element === "None" || element === "" ? null : element;
}

/**
 * Re-roll `(seed, baseType)` with the canonical engine and diff it against the
 * claimed `{rarity, tier, affixes}`. Byte-compat with the on-chain Rust roll:
 * if this returns `ok: false`, the item does not match its seed.
 */
export function verifyRoll(
  seed: bigint | string | number,
  baseType: AffixBaseType,
  claim: RollClaim
): VerifyRollResult {
  const actual = rollItem(parseSeed(seed), baseType);
  const mismatches: string[] = [];

  if (claim.rarity !== actual.rarity) {
    mismatches.push(`rarity: claimed ${claim.rarity}, rolled ${actual.rarity}`);
  }
  if (claim.tier !== actual.tier) {
    mismatches.push(`tier: claimed ${claim.tier}, rolled ${actual.tier}`);
  }
  if (claim.affixes.length !== actual.affixes.length) {
    mismatches.push(
      `affix count: claimed ${claim.affixes.length}, rolled ${actual.affixes.length}`
    );
  } else {
    claim.affixes.forEach((claimed, i) => {
      const rolled = actual.affixes[i];
      const claimedKind = normalizeKind(claimed.kind);
      if (claimedKind !== rolled.kind) {
        mismatches.push(
          `affix[${i}].kind: claimed ${claimedKind}, rolled ${rolled.kind}`
        );
      }
      if (claimed.value !== rolled.value) {
        mismatches.push(
          `affix[${i}].value: claimed ${claimed.value}, rolled ${rolled.value}`
        );
      }
      const claimedElement = normalizeElement(claimed.element);
      const rolledElement = normalizeElement(rolled.element);
      if (claimedElement !== rolledElement) {
        mismatches.push(
          `affix[${i}].element: claimed ${claimedElement ?? "none"}, rolled ${rolledElement ?? "none"}`
        );
      }
    });
  }

  return { ok: mismatches.length === 0, actual, mismatches };
}
