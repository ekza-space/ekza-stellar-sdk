import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { PassportApiError, PassportClient, downloadVerifiedRendition, type PassportRendition } from "../src/passport/index";

const bytes = new TextEncoder().encode("approved model bytes");
const sha256 = createHash("sha256").update(bytes).digest("hex");
const rendition: PassportRendition = { id: `sha256:${sha256}`, sha256, sizeBytes: bytes.length, format: "glb", url: "https://assets.example/avatar.glb" };

describe("passport transport", () => {
  it("calls the default browser fetch with its global receiver for API and asset requests", async () => {
    const browserFetch = vi.fn(function (this: unknown, input: RequestInfo | URL) {
      if (this !== globalThis) throw new TypeError("Illegal invocation");
      return Promise.resolve(String(input) === rendition.url ? new Response(bytes) : Response.json({ status: "pending" }));
    });
    vi.stubGlobal("fetch", browserFetch);
    try {
      const client = new PassportClient("https://avatar.example/api/passport");
      expect(await client.pollDevice("device-secret")).toEqual({ status: "pending" });
      expect(await downloadVerifiedRendition(rendition)).toEqual(bytes);
      expect(browserFetch).toHaveBeenCalledTimes(2);
    } finally { vi.unstubAllGlobals(); }
  });
  it("keeps bearer/device/signature secrets in headers or bodies, with no browser cookies", async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      requests.push({ url: String(url), init: init! });
      return Response.json({ status: "pending" });
    };
    const client = new PassportClient("https://avatar.example/api/passport", { fetchImpl });
    await client.createSession("challenge-secret", "wallet-signature");
    await client.pollDevice("device-secret");
    await client.receipt("bearer-secret", "tx-signature");
    for (const request of requests) {
      expect(request.url).not.toMatch(/secret|signature/);
      expect(request.init.credentials).toBe("omit");
      expect(request.init.redirect).toBe("error");
    }
    expect(requests[2].init.headers).toHaveProperty("Authorization", "Bearer bearer-secret");
    expect(JSON.parse(requests[1].init.body as string)).toEqual({ deviceCode: "device-secret" });
  });
  it("rejects insecure endpoints and credentials; permits explicitly opted-in loopback only", () => {
    expect(() => new PassportClient("http://remote.example/api/passport", { allowLocalhost: true })).toThrow(/HTTPS/);
    expect(() => new PassportClient("http://127.0.0.1:7102/api/passport")).toThrow(/HTTPS/);
    expect(() => new PassportClient("https://user:password@example.test/api/passport")).toThrow(/HTTPS/);
    expect(() => new PassportClient("https://example.test/api/passport?token=secret")).toThrow(/query/);
    expect(() => new PassportClient("http://127.0.0.1:7102/api/passport", { allowLocalhost: true })).not.toThrow();
  });
  it("surfaces expired sessions using status-bearing errors", async () => {
    const client = new PassportClient("https://avatar.example/api/passport", { fetchImpl: async () => Response.json({ error: "Connect again" }, { status: 401 }) });
    await expect(client.library("expired")).rejects.toMatchObject({ status: 401, message: "Connect again" });
    await expect(client.library("expired")).rejects.toBeInstanceOf(PassportApiError);
  });
  it("validates canonical library identities and explicit project approval", async () => {
    const item = { avatarId: "solana:devnet:avatar-data:DxbtsGp9a5aqyvDCB2pz3o4UbKQhrQd4f6vywkB7J5hL", mint: "9Zd6AHAKfodYc3D8aETYQfS7hgsQ8j7g6xnY9X7czaaS", name: "Avatar", thumbnailUrl: "https://assets.example/thumb.png", support: [{ projectId: "omoba", platform: "universal", profile: "humanoid-glb-v1", status: "approved", rendition }] };
    const result = { schema: "ekza.passport.library.v1", network: "solana-devnet", wallet: item.mint, expiresAt: "2030-01-01T00:00:00Z", items: [item] };
    const client = new PassportClient("https://avatar.example/api/passport", { fetchImpl: async () => Response.json(result) });
    expect((await client.library("token")).items[0].support).toHaveLength(1);
    item.support[0].status = "format-compatible";
    await expect(client.library("token")).rejects.toThrow(/approved rendition/);
  });
});

describe("approved rendition download", () => {
  it("returns only bytes with the approved hash and exact size", async () => {
    const fetchImpl = vi.fn(async () => new Response(bytes));
    expect(await downloadVerifiedRendition(rendition, { fetchImpl })).toEqual(bytes);
    expect(fetchImpl).toHaveBeenCalledWith(rendition.url, expect.objectContaining({ credentials: "omit", redirect: "error" }));
  });
  it("rejects corrupt same-sized bytes and undersized files", async () => {
    await expect(downloadVerifiedRendition(rendition, { fetchImpl: async () => new Response(new Uint8Array(bytes.length)) })).rejects.toThrow(/hash/);
    await expect(downloadVerifiedRendition(rendition, { fetchImpl: async () => new Response(bytes.slice(0, -1)) })).rejects.toThrow(/size/);
  });
  it("cancels oversized streaming responses before buffering the entire asset", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(bytes.length + 1)); }, cancel });
    await expect(downloadVerifiedRendition(rendition, { fetchImpl: async () => new Response(stream) })).rejects.toThrow(/size/);
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("rejects mismatched content IDs before any download", async () => {
    const fetchImpl = vi.fn();
    await expect(downloadVerifiedRendition({ ...rendition, id: `sha256:${"0".repeat(64)}` }, { fetchImpl })).rejects.toThrow(/integrity/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
