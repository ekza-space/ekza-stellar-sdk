import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { decodeArenaAssetData } from "../src/chain";
import {
  bridgeArenaAsset,
  bridgeArenaAssets,
  bridgeManifest,
  loadUniverseFromManifest,
  loadBridgedAssetsOnchain,
  EkzaBridge,
  splitBridged,
  isBridgedItem,
  isBridgedCharacter,
  type BridgedItem,
} from "../src/bridge";
import { parseUniverseManifest } from "../src/universe";
import {
  STELLAR_ASSET_PUBKEY,
  buildArenaAssetDataBytes,
} from "./fixtures/chainFixtures";

const manifestJson = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("./fixtures/manifest.json", import.meta.url)),
    "utf8"
  )
);
const manifest = parseUniverseManifest(manifestJson);

// The load-render contract: every bridged asset a renderer consumes exposes
// these fields, regardless of which source produced it.
const RENDER_KEYS = ["id", "name", "kind", "skin", "provenance"] as const;

function hasRenderShape(asset: Record<string, unknown>): boolean {
  return (
    RENDER_KEYS.every((key) => key in asset) &&
    typeof (asset.skin as { image?: unknown }).image === "string" &&
    typeof (asset.skin as { source?: unknown }).source === "string" &&
    typeof (asset.skin as { ref?: unknown }).ref === "string" &&
    typeof (asset.provenance as { universe?: unknown }).universe === "string" &&
    typeof (asset.provenance as { source?: unknown }).source === "string"
  );
}

describe("bridge — on-chain ArenaAssetData path", () => {
  it("folds a decoded ArenaAssetData (Modifier) into a BridgedItem", () => {
    const asset = decodeArenaAssetData(buildArenaAssetDataBytes());
    const bridged = bridgeArenaAsset(
      asset,
      { universe: "wotori-studio-starter-pack" },
      "ArenaAssetPda1111111111111111111111111111111"
    );

    expect(bridged.kind).toBe("item");
    expect(hasRenderShape(bridged as unknown as Record<string, unknown>)).toBe(
      true
    );
    expect(bridged.provenance.source).toBe("stellar-onchain");
    // The StellarAsset skin ref is captured as the cross-world handle.
    expect(bridged.skin.source).toBe("StellarAsset");
    expect(bridged.provenance.assetPubkey).toBe(STELLAR_ASSET_PUBKEY);
    expect(bridged.provenance.arenaAssetPubkey).toContain("ArenaAssetPda");
    const item = bridged as BridgedItem;
    expect(item.slot).toBeDefined();
    expect(item.statsDelta).toEqual({ hp: 0, attack: 2, armor: 0, speed: 0 });
    expect(item.element).toBe("Fire");
  });

  it("folds a decoded ArenaAssetData (Avatar) into a BridgedCharacter", () => {
    // Same decoded record, forced to the Avatar card kind, proves both kinds
    // fold from one on-chain shape.
    const asset = { ...decodeArenaAssetData(buildArenaAssetDataBytes()), cardKind: "Avatar" as const };
    const bridged = bridgeArenaAsset(asset);
    expect(isBridgedCharacter(bridged)).toBe(true);
    if (isBridgedCharacter(bridged)) {
      expect(bridged.slotMask).toBe(asset.slotMask);
      expect(bridged.skillIds).toEqual(asset.skillIds);
    }
  });

  it("bridgeArenaAssets preserves the account pubkey as provenance", () => {
    const asset = decodeArenaAssetData(buildArenaAssetDataBytes());
    const [bridged] = bridgeArenaAssets([{ pubkey: "PDA-XYZ", data: asset }]);
    expect(bridged.provenance.arenaAssetPubkey).toBe("PDA-XYZ");
  });
});

describe("bridge — manifest path", () => {
  it("folds every avatar + modifier into the bridged shape", () => {
    const bridged = bridgeManifest(manifest);
    const { characters, items } = splitBridged(bridged);
    expect(characters.length).toBe(manifest.avatars.length);
    expect(items.length).toBe(manifest.modifiers.length);

    for (const asset of bridged) {
      expect(hasRenderShape(asset as unknown as Record<string, unknown>)).toBe(
        true
      );
      expect(asset.provenance.source).toBe("manifest");
      expect(asset.provenance.universe).toBe("wotori-studio-starter-pack");
    }

    const hat = items.find((i) => i.id === "burning_wizard_hat");
    expect(hat?.slot).toBe("Head");
    expect(hat?.element).toBe("Fire");
    expect(hat?.statsDelta).toEqual({ hp: -2, attack: 5, armor: 0, speed: 0 });
  });

  it("loadUniverseFromManifest fetches + folds (injected fetch)", async () => {
    const fetchImpl = (async () => ({
      ok: true,
      status: 200,
      json: async () => manifestJson,
    })) as unknown as typeof fetch;

    const bridged = await loadUniverseFromManifest(
      "https://example.test/manifest.json",
      { fetchImpl }
    );
    expect(bridged.length).toBe(
      manifest.avatars.length + manifest.modifiers.length
    );
    expect(bridged.every((a) => a.provenance.source === "manifest")).toBe(true);
  });
});

describe("bridge — convergence (both sources, one shape)", () => {
  it("an on-chain item and a manifest item share the same render shape", () => {
    const onchain = bridgeArenaAsset(
      decodeArenaAssetData(buildArenaAssetDataBytes())
    );
    const fromManifest = bridgeManifest(manifest).find(isBridgedItem)!;

    // Structural convergence: identical set of render-critical keys.
    const shape = (a: object) =>
      RENDER_KEYS.every((k) => k in a) && "slot" in a && "statsDelta" in a;
    expect(shape(onchain)).toBe(true);
    expect(shape(fromManifest)).toBe(true);

    // Both are `kind: "item"`, differing only in provenance.source.
    expect(onchain.kind).toBe("item");
    expect(fromManifest.kind).toBe("item");
    expect(onchain.provenance.source).toBe("stellar-onchain");
    expect(fromManifest.provenance.source).toBe("manifest");
  });
});

describe("bridge — facade + offline safety", () => {
  it("loadBridgedAssetsOnchain resolves to [] with no RPC configured", async () => {
    expect(await loadBridgedAssetsOnchain()).toEqual([]);
    expect(await loadBridgedAssetsOnchain({ rpcUrl: undefined })).toEqual([]);
  });

  it("EkzaBridge unifies the manifest path (on-chain disabled offline)", async () => {
    const fetchImpl = (async () => ({
      ok: true,
      status: 200,
      json: async () => manifestJson,
    })) as unknown as typeof fetch;

    const bridge = new EkzaBridge({
      manifestUrl: "https://example.test/manifest.json",
      // A duck-typed connection with no reachable endpoint stays offline-safe.
      chain: { rpcEndpoint: "" },
      fetchImpl,
    });

    const all = await bridge.loadAll();
    expect(all.length).toBe(
      manifest.avatars.length + manifest.modifiers.length
    );
    const characters = await bridge.characters();
    const items = await bridge.items();
    expect(characters.length).toBe(manifest.avatars.length);
    expect(items.length).toBe(manifest.modifiers.length);
  });
});
