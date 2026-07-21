/**
 * IPFS gateway + metadata-uploader utilities. Pure fetch + base64 — no
 * web3, no Node-only APIs — so everything works in the browser AND in Node.
 */

export const DEFAULT_IPFS_GATEWAY = "https://ipfs.io/ipfs/";

function readEnv(name: string): string | undefined {
  const value = typeof process !== "undefined" ? process.env?.[name] : undefined;
  return value && value.length > 0 ? value : undefined;
}

/** Gateway base from an explicit arg or env (`EKZA_IPFS_GATEWAY` /
 *  `NEXT_PUBLIC_IPFS_GATEWAY`), normalized to a trailing slash. */
export function ipfsGatewayBase(gateway?: string): string {
  const base =
    gateway ??
    readEnv("EKZA_IPFS_GATEWAY") ??
    readEnv("NEXT_PUBLIC_IPFS_GATEWAY") ??
    DEFAULT_IPFS_GATEWAY;
  return base.endsWith("/") ? base : `${base}/`;
}

/** Strip any `ipfs://` prefix so the CID can be appended to a gateway. */
export function normalizeCid(cid: string): string {
  return cid.replace(/^ipfs:\/\//i, "").replace(/^\/+/, "");
}

/** Full gateway URL for a CID (accepts bare CIDs and `ipfs://` URIs). */
export function ipfsUrl(cid: string, gateway?: string): string {
  return `${ipfsGatewayBase(gateway)}${normalizeCid(cid)}`;
}

// ---------------------------------------------------------------------------
// Metadata uploader seam (mint flows need a `uri` for the on-chain call)
// ---------------------------------------------------------------------------

export type UploadMetadata = (json: unknown) => Promise<string>;

function base64Json(json: unknown): string {
  const text = JSON.stringify(json);
  if (typeof btoa === "function") {
    // Browser: utf-8 safe base64.
    return btoa(unescape(encodeURIComponent(text)));
  }
  // Node fallback.
  return Buffer.from(text, "utf8").toString("base64");
}

/**
 * Encode metadata JSON as an inline `data:` URI (no network). Zero-network
 * dev fallback. Note: Metaplex caps `uri` at 200 bytes, so large metadata
 * won't fit — fine for tiny dev payloads, use a real pin for anything real.
 */
export const inlineDataUploader: UploadMetadata = async (json) =>
  `data:application/json;base64,${base64Json(json)}`;

/**
 * POST the metadata JSON to an app-side pinning route (e.g. `/api/ipfs`
 * backed by Pinata or Kubo) that returns `{ uri }`. Falls back to an inline
 * data: URI if the route is missing or errors, so a mint never hard-fails on
 * a flaky pin in dev.
 */
export function apiRouteUploader(
  endpoint = "/api/ipfs",
  fetchImpl: typeof fetch = globalThis.fetch
): UploadMetadata {
  return async (json) => {
    try {
      const res = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(json),
      });
      if (!res.ok) throw new Error(`ipfs route ${res.status}`);
      const body = (await res.json()) as { uri?: string };
      if (!body.uri) throw new Error("ipfs route returned no uri");
      return body.uri;
    } catch {
      // Degrade to inline so the mint still completes in dev.
      return inlineDataUploader(json);
    }
  };
}
