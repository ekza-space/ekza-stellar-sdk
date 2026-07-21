import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  parseUniverseManifest,
  resolveManifestAsset,
  manifestSkinPools,
  pickSkin,
} from "../src/universe";
import {
  DEFAULT_IPFS_GATEWAY,
  ipfsUrl,
  normalizeCid,
} from "../src/assets";
import { resolveSkin } from "../src/assets";

const fixture = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("./fixtures/manifest.json", import.meta.url)),
    "utf8"
  )
);

describe("universe manifest", () => {
  it("parses the starter-pack fixture", () => {
    const manifest = parseUniverseManifest(fixture);
    expect(manifest.universe).toBe("wotori-studio-starter-pack");
    expect(manifest.avatars.length).toBeGreaterThan(0);
    expect(manifest.modifiers.length).toBeGreaterThan(0);
    expect(manifest.avatars[0]).toHaveProperty("id");
    expect(manifest.avatars[0]).toHaveProperty("portrait");
  });

  it("rejects non-object input", () => {
    expect(() => parseUniverseManifest(null)).toThrow();
    expect(() => parseUniverseManifest("nope")).toThrow();
  });

  it("resolves asset paths relative to a manifest URL, leaving absolute ones", () => {
    expect(
      resolveManifestAsset("/starter-pack/x.png", "https://cdn.example/m.json")
    ).toBe("https://cdn.example/starter-pack/x.png");
    expect(resolveManifestAsset("https://x/y.png", "https://cdn/m.json")).toBe(
      "https://x/y.png"
    );
    expect(resolveManifestAsset(undefined)).toBe("");
  });
});

describe("skin pools", () => {
  it("builds skin pools per base type from a manifest and picks deterministically", () => {
    const manifest = parseUniverseManifest(fixture);
    const pools = manifestSkinPools(manifest);
    expect(pools.Weapon.length).toBeGreaterThan(0);

    const a = pickSkin(pools.Weapon, 7);
    const b = pickSkin(pools.Weapon, 7);
    expect(a).toEqual(b); // same index → same skin
    expect(a).toBeDefined();
  });
});

describe("ipfs + resolveSkin", () => {
  it("normalizes CIDs and builds gateway URLs", () => {
    expect(normalizeCid("ipfs://Qm123")).toBe("Qm123");
    expect(ipfsUrl("Qm123")).toBe(`${DEFAULT_IPFS_GATEWAY}Qm123`);
  });

  it("resolves an IPFS chain skin to a gateway image url", () => {
    const skin = resolveSkin({ kind: "Ipfs", cid: "Qmabc" }, "Weapon");
    expect(skin.source).toBe("Ipfs");
    expect(skin.image).toContain("Qmabc");
  });
});
