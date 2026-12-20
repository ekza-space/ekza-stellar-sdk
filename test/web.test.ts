import { createHash, webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { avatarReference } from "../src/catalog";
import { RegistryClient, WebAvatarLibrary, type WebAvatar } from "../src/web";

const bytes = Buffer.alloc(20);
bytes.write("glTF");
bytes.writeUInt32LE(2, 4);
bytes.writeUInt32LE(bytes.length, 8);
const sha256 = createHash("sha256").update(bytes).digest("hex");
const avatar: WebAvatar = {
  id: "ekza:avatar:11111111-1111-4111-8111-111111111111",
  revisionId: "22222222-2222-4222-8222-222222222222",
  name: "Fixture",
  license: { text: "CC0", attribution: "Example" },
  rendition: {
    format: "vrm0", platform: "universal", profile: "vrm-humanoid-v1",
    sizeBytes: bytes.length, sha256,
    downloadUrl: `https://registry.test/v1/studio/assets/${sha256}/rendition`,
  },
};
const other = {
  ...avatar, id: avatar.id.replace("1111", "3333"),
  rendition: { ...avatar.rendition, downloadUrl: "https://second.test/model.vrm" },
};
const library = (fetchImpl: typeof fetch, concurrency = 3, timeoutMs = 60000) => {
  const sdk = new WebAvatarLibrary({ fetchImpl, concurrency, timeoutMs });
  sdk.replaceCatalogue([avatar, other]);
  return sdk;
};
const ok = () => new Response(Uint8Array.from(bytes));
const response = () => {
  let finish!: (value: Response) => void;
  const promise = new Promise<Response>((resolve) => { finish = resolve; });
  return { promise, finish };
};

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  let next = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:test-" + ++next);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("browser avatar library", () => {
  it("filters the Registry response by the chosen game and VRM profile", async () => {
    const item = {
      ...avatar, access: "free", origin: { kind: "studio", revisionId: avatar.revisionId },
      projectSupport: [{ projectId: "demo-app", platform: "universal", profile: "vrm-humanoid-v1", status: "approved" }],
      renditions: [avatar.rendition],
    };
    const fetcher = vi.fn(async () => Response.json({ schema: "ekza.avatar.catalog.v2", count: 1, items: [item] }));
    const registry = new RegistryClient("https://registry.test", fetcher);
    expect(await registry.catalogue()).toEqual([]);
    const sdk = new WebAvatarLibrary();
    sdk.replaceCatalogue(await registry.catalogue("demo-app"));
    expect(sdk.find(item.id)?.revisionId).toBe(item.revisionId);
    expect(fetcher).toHaveBeenCalledWith(
      "https://registry.test/v2/avatars?project=demo-app&platform=universal&profile=vrm-humanoid-v1",
      expect.objectContaining({ credentials: "omit" }),
    );
    await expect(registry.catalogue("demo&project=other")).rejects.toThrow();
  });

  it("shares an in-flight load and reclaims the URL after the last renderer leaves", async () => {
    const fetcher = vi.fn(async () => ok());
    const sdk = library(fetcher);
    const [a, b] = await Promise.all([sdk.acquire(avatar), sdk.acquire(avatar)]);
    const c = await sdk.acquire(avatar);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(a.objectUrl).toBe(b.objectUrl);
    a.release(); a.release(); b.release();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    c.release();
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith(a.objectUrl);
    const d = await sdk.acquire(avatar);
    expect(d.objectUrl).not.toBe(a.objectUrl);
    d.release();
  });

  it("cannot fetch a reference supplied by a peer or mutate a trusted snapshot", async () => {
    const fetcher = vi.fn(async () => ok());
    const sdk = library(fetcher);
    const spoof = { ...avatar.rendition, downloadUrl: "https://other.test/model" };
    expect(sdk.resolveReference("ekza-v2:invalid")).toBeUndefined();
    expect(sdk.resolveReference(avatarReference(spoof))).toBeUndefined();
    expect(sdk.resolveReference(avatarReference(avatar.rendition))?.id).toBe(avatar.id);
    await expect(sdk.acquire({ ...avatar, rendition: spoof })).rejects.toThrow("approved");
    await expect(sdk.acquire({ ...avatar, revisionId: other.id.slice(12) })).rejects.toThrow("approved");
    expect(fetcher).not.toHaveBeenCalled();
    const copy = structuredClone(avatar);
    const list = sdk.replaceCatalogue([copy]);
    copy.rendition.downloadUrl = spoof.downloadUrl;
    expect(Object.isFrozen(list[0].rendition)).toBe(true);
    expect(sdk.find(avatar.id)?.rendition.downloadUrl).toBe(avatar.rendition.downloadUrl);
  });

  it("keeps the previous list on malformed refresh and revokes on healthy withdrawal", async () => {
    const sdk = library(async () => ok());
    const model = await sdk.acquire(avatar);
    expect(() => sdk.replaceCatalogue([avatar, avatar])).toThrow();
    expect(() => sdk.replaceCatalogue([{ ...other, revisionId: "" }])).toThrow();
    expect(sdk.find(avatar.id)).toBeDefined();
    sdk.replaceCatalogue([avatar]);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    sdk.replaceCatalogue([]);
    expect(sdk.find(avatar.id)).toBeUndefined();
    model.release();
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith(model.objectUrl);
  });

  it("aborts just one waiter while another still needs the bytes", async () => {
    const gate = response();
    let transfer: AbortSignal | undefined;
    const sdk = library(async (_, options) => {
      transfer = options?.signal ?? undefined;
      return gate.promise;
    });
    const controller = new AbortController();
    const a = sdk.acquire(avatar, controller.signal);
    const b = sdk.acquire(avatar);
    controller.abort();
    await expect(a).rejects.toMatchObject({ name: "AbortError" });
    expect(transfer?.aborted).toBe(false);
    gate.finish(ok());
    (await b).release();
  });

  it("holds the slot until the cancelled fetch drains and skips abandoned queue entries", async () => {
    const gate = response();
    const fetcher = vi.fn().mockReturnValueOnce(gate.promise).mockResolvedValueOnce(ok());
    const sdk = library(fetcher, 1);
    const cancel = new AbortController();
    const a = sdk.acquire(avatar, cancel.signal);
    const b = sdk.acquire(other, cancel.signal);
    cancel.abort();
    await Promise.all([a, b].map(p => expect(p).rejects.toMatchObject({ name: "AbortError" })));
    const next = sdk.acquire(other);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
    gate.finish(ok());
    (await next).release();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("times out stalled loads without keeping a bad entry", async () => {
    const gate = response();
    const sdk = library(vi.fn().mockReturnValueOnce(gate.promise).mockResolvedValueOnce(ok()), 1, 50);
    await expect(sdk.acquire(avatar)).rejects.toThrow("timed out");
    gate.finish(ok());
    (await sdk.acquire(avatar)).release();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });

  it("rejects mutated bytes and retries using only the trusted download URL", async () => {
    const bad = Uint8Array.from(bytes);
    bad[19]++;
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(bad)).mockResolvedValueOnce(ok());
    const sdk = library(fetcher);
    sdk.replaceCatalogue([{ ...avatar, rendition: Object.assign({}, avatar.rendition, { url: "https://wrong.test" }) }]);
    await expect(sdk.acquire(avatar)).rejects.toThrow("hash");
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(fetcher.mock.calls[0][0]).toBe(avatar.rendition.downloadUrl);
    (await sdk.acquire(avatar)).release();
  });
});
