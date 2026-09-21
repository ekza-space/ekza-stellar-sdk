import { describe, it, expect } from "vitest";
import { createHash, webcrypto } from "node:crypto";
import {
  avatarReference,
  parseAvatarReference,
  parseCatalogue,
  spaceAvatars,
  downloadSpaceAvatar,
  RegistryClient,
  type RegistryAvatar,
} from "../src/catalog";
const hash = "a".repeat(64);
const item: RegistryAvatar = {
  id: "ekza:avatar:11111111-1111-4111-8111-111111111111",
  name: "Test",
  access: "free",
  origin: {
    kind: "studio",
    revisionId: "22222222-2222-4222-8222-222222222222",
  },
  license: { text: "CC0", attribution: "Artist" },
  renditions: [
    {
      platform: "universal",
      profile: "vrm-humanoid-v1",
      format: "vrm1",
      sha256: hash,
      sizeBytes: 20,
      downloadUrl: `https://registry.test/v1/studio/assets/${hash}/rendition`,
    },
  ],
  projectSupport: [
    {
      projectId: "ekza-space",
      platform: "universal",
      profile: "vrm-humanoid-v1",
      status: "approved",
    },
  ],
};
describe("Space catalogue", () => {
  it("requires a complete v2 envelope, including for an empty catalogue", () => {
    expect(
      parseCatalogue({ schema: "ekza.avatar.catalog.v2", count: 0, items: [] }),
    ).toEqual([]);
    for (const v of [
      {},
      { items: [] },
      { schema: "ekza.avatar.catalog.v2", count: 2, items: [item] },
    ])
      expect(() => parseCatalogue(v)).toThrow();
  });
  it("admits only free Studio releases approved for the exact Space profile", () => {
    expect(spaceAvatars([item])).toHaveLength(1);
    for (const patch of [
      { access: "owned" },
      { projectSupport: [] },
      { origin: { kind: "solana" } },
    ])
      expect(spaceAvatars([{ ...item, ...patch } as RegistryAvatar])).toEqual(
        [],
      );
    expect(() => spaceAvatars([item, item])).toThrow("Ambiguous");
  });
  it("rejects malformed, oversized and ambiguous renditions", () => {
    for (const patch of [
      { sha256: "x" },
      { sizeBytes: 0 },
      { sizeBytes: 100000000 },
      { downloadUrl: "javascript:alert(1)" },
    ])
      expect(() =>
        spaceAvatars([
          { ...item, renditions: [{ ...item.renditions[0], ...patch }] },
        ]),
      ).toThrow();
    expect(() =>
      spaceAvatars([
        { ...item, renditions: [...item.renditions, ...item.renditions] },
      ]),
    ).toThrow();
  });
  it("network references preserve the approved hash and URL", () => {
    expect(parseAvatarReference(avatarReference(item.renditions[0]))).toEqual(
      item.renditions[0],
    );
    expect(parseAvatarReference("/default.vrm")).toBeNull();
    expect(() => parseAvatarReference("ekza-v2:{}")).toThrow();
  });
  it("does not accept outages or partial success as a new catalogue", async () => {
    for (const response of [
      new Response("{}", { status: 503 }),
      new Response(
        JSON.stringify({
          schema: "ekza.avatar.catalog.v2",
          count: 0,
          items: [],
        }),
        { headers: { "x-studio-status": "unavailable" } },
      ),
    ]) {
      await expect(
        new RegistryClient(
          "https://registry.test",
          async () => response,
        ).catalogue(),
      ).rejects.toThrow();
    }
  });
  it("checks bytes, hash and GLB header before returning a model", async () => {
    const bytes = new Uint8Array(20);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, 0x46546c67, true);
    view.setUint32(4, 2, true);
    view.setUint32(8, bytes.length, true);
    const original = globalThis.fetch;
    Object.defineProperty(globalThis, "crypto", {
      value: webcrypto,
      configurable: true,
    });
    globalThis.fetch = async () => new Response(bytes);
    try {
      const r = {
        ...item.renditions[0],
        sha256: createHash("sha256").update(bytes).digest("hex"),
      };
      expect((await downloadSpaceAvatar(r)).size).toBe(20);
      await expect(downloadSpaceAvatar({ ...r, sha256: hash })).rejects.toThrow(
        "hash",
      );
      await expect(
        downloadSpaceAvatar({ ...r, sizeBytes: 21 }),
      ).rejects.toThrow("size");
      bytes[0] = 0;
      await expect(
        downloadSpaceAvatar({
          ...r,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        }),
      ).rejects.toThrow("container");
    } finally {
      globalThis.fetch = original;
    }
  });
});
