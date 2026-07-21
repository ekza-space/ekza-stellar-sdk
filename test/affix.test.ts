import { describe, expect, it } from "vitest";
import {
  AFFIX_KINDS,
  MAX_AFFIXES,
  RARITY_WEIGHTS,
  SECONDARY,
  SECONDARY_COUNT_BY_RARITY,
  SECONDARY_WEIGHTS,
  TIER_BY_RARITY,
  AFFIX_RARITIES,
  primaryKindFor,
  rollItem,
  splitmix64,
  type RolledAffix,
  type RolledItem,
} from "../src/affix";
import { verifyRoll, seedToHex, parseSeed } from "../src/affix";

// Golden vector seed from the frozen spec §10.6 (byte-identical to the Rust
// on-chain generator). This is the SDK's provably-fair contract.
const GOLDEN_SEED = 0x123456789abcdef0n;

const EXPECTED_GOLDEN = {
  rarity: "Common",
  tier: 1,
  affixes: [{ kind: "FlatAtk", value: 8, element: null }],
} as const;

type NormalizedAffix = { kind: string; value: number; element: string | null };

function normalizeAffix(affix: {
  kind: string;
  value: number;
  element?: string | null;
}): NormalizedAffix {
  return {
    kind: affix.kind,
    value: affix.value,
    element: affix.element && affix.element !== "None" ? affix.element : null,
  };
}

function normalize(item: {
  rarity: string;
  tier: number;
  affixes: Array<{ kind: string; value: number; element?: string | null }>;
}) {
  return {
    rarity: item.rarity,
    tier: item.tier,
    affixes: item.affixes.map(normalizeAffix),
  };
}

describe("splitmix64", () => {
  it("matches the reference splitmix64 stream from seed 0", () => {
    const expected = [
      0xe220a8397b1dcdafn,
      0x6e789e6aa1b965f4n,
      0x06c45d188009454fn,
      0xf88bb8a8724c81ecn,
    ];
    let state = 0n;
    for (const want of expected) {
      const step = splitmix64(state);
      expect(step.value).toBe(want);
      state = step.next;
    }
  });
});

describe("affix tables (canon parity)", () => {
  it("has 9 distinct kinds in the contracted id order", () => {
    expect([...AFFIX_KINDS]).toEqual([
      "FlatHp",
      "FlatAtk",
      "FlatArmor",
      "FlatSpeed",
      "ElementFire",
      "ElementIce",
      "ElementPoison",
      "Lifesteal",
      "Crit",
    ]);
  });

  it("keeps the rarity weights (600/280/90/29/1 = 1/1000 Mythic)", () => {
    expect([...RARITY_WEIGHTS]).toEqual([600, 280, 90, 29, 1]);
    expect(RARITY_WEIGHTS.reduce((s, w) => s + w, 0)).toBe(1000);
  });

  it("extends the rarity ladder with Mythic", () => {
    expect([...AFFIX_RARITIES]).toEqual([
      "Common",
      "Rare",
      "Epic",
      "Legendary",
      "Mythic",
    ]);
    expect(MAX_AFFIXES).toBe(5);
  });

  it("keeps tier + secondary-count tables by rarity id", () => {
    expect([...TIER_BY_RARITY]).toEqual([1, 2, 3, 4, 5]);
    expect([...SECONDARY_COUNT_BY_RARITY]).toEqual([0, 1, 2, 3, 4]);
  });

  it("keeps the SECONDARY pool order, weights and ranges", () => {
    expect(SECONDARY.map((d) => d.kind)).toEqual([
      "FlatSpeed",
      "ElementFire",
      "ElementIce",
      "ElementPoison",
      "Lifesteal",
      "Crit",
    ]);
    expect(SECONDARY.map((d) => d.weight)).toEqual([...SECONDARY_WEIGHTS]);
    expect([...SECONDARY_WEIGHTS]).toEqual([24, 14, 14, 14, 12, 10]);
    for (const def of SECONDARY) {
      if (def.element) expect(def.lo).toBe(def.hi);
    }
  });

  it("maps base types to their guaranteed primary kind", () => {
    expect(primaryKindFor("Weapon")).toBe("FlatAtk");
    expect(primaryKindFor("Armor")).toBe("FlatArmor");
    expect(primaryKindFor("Head")).toBe("FlatHp");
    expect(primaryKindFor("Charm")).toBeNull();
  });
});

describe("rollItem determinism", () => {
  it("produces identical items for the same seed + base type", () => {
    const a = rollItem(GOLDEN_SEED, "Weapon");
    const b = rollItem(GOLDEN_SEED, "Weapon");
    expect(b).toEqual(a);
  });

  it("always grants the guaranteed primary; common = primary only", () => {
    for (let i = 0n; i < 300n; i += 1n) {
      const item = rollItem(0x123n * (i + 1n), "Weapon");
      expect(item.affixes.length).toBeGreaterThanOrEqual(1);
      expect(item.affixes[0].kind).toBe("FlatAtk");
      if (item.rarity === "Common") expect(item.affixes).toHaveLength(1);
    }
  });

  it("respects MAX_AFFIXES, the secondary-count gate, and dedups kinds", () => {
    for (let i = 0n; i < 300n; i += 1n) {
      const item = rollItem(0x55n * (i + 1n), "Charm");
      const rarityId = AFFIX_RARITIES.indexOf(item.rarity);
      const maxForRarity = 1 + SECONDARY_COUNT_BY_RARITY[rarityId];
      expect(item.affixes.length).toBeLessThanOrEqual(maxForRarity);
      expect(item.affixes.length).toBeLessThanOrEqual(MAX_AFFIXES);
      const kinds = item.affixes.map((a: RolledAffix) => a.kind);
      expect(new Set(kinds).size).toBe(kinds.length);
    }
  });
});

describe("golden vector (Rust ⇄ TS parity)", () => {
  it("matches the canonical roll for seed 0x123456789ABCDEF0 / Weapon", () => {
    const item: RolledItem = rollItem(GOLDEN_SEED, "Weapon");
    expect(normalize(item)).toEqual(
      normalize({
        rarity: EXPECTED_GOLDEN.rarity,
        tier: EXPECTED_GOLDEN.tier,
        affixes: EXPECTED_GOLDEN.affixes.map((a) => ({ ...a })),
      })
    );
  });
});

describe("verifyRoll", () => {
  it("accepts a matching claim and round-trips the hex seed", () => {
    const hex = seedToHex(GOLDEN_SEED);
    expect(parseSeed(hex)).toBe(GOLDEN_SEED);
    const item = rollItem(GOLDEN_SEED, "Weapon");
    const result = verifyRoll(hex, "Weapon", {
      rarity: item.rarity,
      tier: item.tier,
      affixes: item.affixes,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects a tampered claim", () => {
    const item = rollItem(GOLDEN_SEED, "Weapon");
    const result = verifyRoll(GOLDEN_SEED, "Weapon", {
      rarity: "Mythic",
      tier: item.tier,
      affixes: item.affixes,
    });
    expect(result.ok).toBe(false);
    expect(result.mismatches.length).toBeGreaterThan(0);
  });
});
