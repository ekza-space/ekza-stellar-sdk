/**
 * `@ekza/stellar-sdk/avatars` — the shared solana-avatars NFT decoder.
 *
 * Ownership comes from legacy SPL Token accounts, identity/model data comes
 * from Metaplex Token Metadata, and gameplay entropy is the mint address
 * itself. The module intentionally depends only on the SDK's existing optional
 * `@solana/web3.js` peer dependency.
 */

import {
  PublicKey,
  type Connection,
} from "@solana/web3.js";
import { ipfsGatewayBase, normalizeCid } from "../assets/ipfs";

/** Legacy SPL Token program used by solana-avatars mints. */
export const AVATAR_TOKEN_PROGRAM_ID = new PublicKey(
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
);

/** Metaplex Token Metadata program holding each NFT's metadata PDA. */
export const AVATAR_METADATA_PROGRAM_ID = new PublicKey(
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s"
);

const metadataSeed = new TextEncoder().encode("metadata");

/** `metadata` PDA for an NFT mint under Metaplex Token Metadata. */
export function avatarMetadataPda(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [metadataSeed, AVATAR_METADATA_PROGRAM_ID.toBuffer(), mint.toBuffer()],
    AVATAR_METADATA_PROGRAM_ID
  )[0];
}

/** Metaplex JSON attribute normalized to the SDK's camelCase style. */
export type AvatarTrait = {
  traitType: string;
  value: string | number;
  displayType?: string;
};

/** One wallet-owned, renderable solana-avatars-compatible NFT. */
export type EkzaAvatar = {
  /** NFT mint (base58), also the stable cross-app identity. */
  mint: string;
  /** Current SPL token holder (base58). */
  owner: string;
  /** Deterministic gameplay seed. Always equal to `mint`. */
  seed: string;
  /** Display name from JSON metadata, falling back to on-chain metadata. */
  name: string;
  /** Ready-to-fetch GLB/VRM URL. */
  modelUrl: string;
  /** Normalized Metaplex `attributes`. */
  traits: AvatarTrait[];
};

/** The fixed Metaplex metadata fields needed before fetching its JSON URI. */
export type MetaplexMetadataHead = {
  name: string;
  symbol: string;
  uri: string;
};

export type LoadOwnedAvatarsOptions = {
  /** Injectable fetch for tests/custom runtimes. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
  /** Primary gateway used for bare CIDs and `ipfs://` URIs. */
  ipfsGateway?: string;
  /** Maximum simultaneous off-chain metadata requests (default 6). */
  metadataConcurrency?: number;
};

type ParsedTokenAccountLike = {
  account: { data: unknown };
};

type MetadataCandidate = {
  mint: string;
  head: MetaplexMetadataHead;
};

const RPC_METADATA_BATCH = 100;
const DEFAULT_METADATA_CONCURRENCY = 6;
/** Space's established primary gateway when the caller supplies no override. */
export const DEFAULT_AVATAR_IPFS_GATEWAY =
  "https://ekza.mypinata.cloud/ipfs/";
const FALLBACK_IPFS_GATEWAYS = [
  "https://ekza.io/ipfs/",
  "https://dweb.link/ipfs/",
] as const;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.replace(/\0/g, "").trim() : "";
}

/**
 * Extract NFT mint addresses from `getParsedTokenAccountsByOwner().value`.
 * Mirrors Space's ownership gate: raw amount `1` and mint decimals `0`.
 */
export function extractOwnedNftMints(
  accounts: readonly ParsedTokenAccountLike[]
): string[] {
  const mints: string[] = [];
  const seen = new Set<string>();

  for (const entry of accounts) {
    const data = record(entry.account.data);
    const parsed = record(data?.parsed);
    const info = record(parsed?.info);
    const tokenAmount = record(info?.tokenAmount);
    const mint = cleanString(info?.mint);
    if (
      tokenAmount?.amount !== "1" ||
      tokenAmount.decimals !== 0 ||
      !mint ||
      seen.has(mint)
    ) {
      continue;
    }

    // Ignore malformed parsed RPC records without failing the whole wallet.
    try {
      const normalized = new PublicKey(mint).toBase58();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        mints.push(normalized);
      }
    } catch {
      // Not a Solana pubkey.
    }
  }

  return mints;
}

/**
 * Decode the Borsh prefix of a Metaplex `Metadata` account.
 *
 * Layout: key (1) | update_authority (32) | mint (32) | name | symbol | uri,
 * where each string is a little-endian u32 length followed by UTF-8 bytes.
 * Malformed/truncated accounts return `null` so one bad NFT cannot hide the
 * rest of a wallet.
 */
export function decodeMetaplexMetadataHead(
  accountData: Uint8Array
): MetaplexMetadataHead | null {
  try {
    const view = new DataView(
      accountData.buffer,
      accountData.byteOffset,
      accountData.byteLength
    );
    const decoder = new TextDecoder();
    let offset = 1 + 32 + 32;

    const readString = (): string => {
      if (offset + 4 > accountData.byteLength) {
        throw new Error("truncated Metaplex string length");
      }
      const length = view.getUint32(offset, true);
      offset += 4;
      if (offset + length > accountData.byteLength) {
        throw new Error("truncated Metaplex string");
      }
      const value = decoder.decode(accountData.subarray(offset, offset + length));
      offset += length;
      return cleanString(value);
    };

    return {
      name: readString(),
      symbol: readString(),
      uri: readString(),
    };
  } catch {
    return null;
  }
}

/** Normalize a Metaplex JSON `attributes` array. Invalid entries are ignored. */
export function parseAvatarTraits(metadata: unknown): AvatarTrait[] {
  const attributes = record(metadata)?.attributes;
  if (!Array.isArray(attributes)) return [];

  const traits: AvatarTrait[] = [];
  for (const attribute of attributes) {
    const raw = record(attribute);
    if (!raw) continue;
    const traitType = cleanString(raw.trait_type ?? raw.traitType);
    if (!traitType) continue;
    const rawValue = raw.value;
    if (typeof rawValue !== "string" && typeof rawValue !== "number") continue;
    const displayType = cleanString(raw.display_type ?? raw.displayType);
    traits.push({
      traitType,
      value: rawValue,
      ...(displayType ? { displayType } : {}),
    });
  }
  return traits;
}

/**
 * Find the avatar model URI in Metaplex JSON.
 *
 * This preserves Space's precedence: an explicitly typed GLB/VRM file wins;
 * `animation_url` is the compatibility fallback.
 */
export function findAvatarModelUri(metadata: unknown): string {
  const raw = record(metadata);
  const properties = record(raw?.properties);
  const files = properties?.files;
  if (Array.isArray(files)) {
    for (const file of files) {
      const candidate = record(file);
      const type = cleanString(candidate?.type).toLowerCase();
      if (type !== "model/gltf-binary" && type !== "model/vrm") continue;
      const uri = cleanString(candidate?.uri);
      if (uri) return uri;
    }
  }
  return cleanString(raw?.animation_url ?? raw?.animationUrl);
}

function normalizedGateway(value: string): string {
  return value.endsWith("/") ? value : `${value}/`;
}

function configuredAvatarGateway(explicit?: string): string {
  if (explicit?.trim()) return explicit.trim();
  const env =
    typeof process !== "undefined"
      ? process.env?.EKZA_IPFS_GATEWAY ??
        process.env?.NEXT_PUBLIC_IPFS_GATEWAY ??
        process.env?.VITE_IPFS_GATEWAY
      : undefined;
  return env?.trim() || DEFAULT_AVATAR_IPFS_GATEWAY;
}

/**
 * Build fetch candidates for HTTP, Arweave, local and IPFS asset references.
 * The first candidate is the canonical URL returned as `modelUrl`.
 */
export function avatarAssetUrlCandidates(
  uri: string,
  ipfsGateway?: string
): string[] {
  const value = cleanString(uri);
  if (!value) return [];
  if (/^https?:\/\//i.test(value) || /^(data|blob):/i.test(value)) return [value];
  if (/^ar:\/\//i.test(value)) {
    return [`https://arweave.net/${value.slice("ar://".length)}`];
  }
  if (value.startsWith("/") && !value.startsWith("/ipfs/")) return [value];

  const path = normalizeCid(value).replace(/^ipfs\//i, "");
  const gateways = [
    ipfsGatewayBase(configuredAvatarGateway(ipfsGateway)),
    ...FALLBACK_IPFS_GATEWAYS,
  ].map(normalizedGateway);
  return [...new Set(gateways)].map((gateway) => `${gateway}${path}`);
}

/** Resolve an avatar asset reference to its primary browser-fetchable URL. */
export function resolveAvatarAssetUrl(
  uri: string,
  ipfsGateway?: string
): string {
  return avatarAssetUrlCandidates(uri, ipfsGateway)[0] ?? "";
}

async function mapWithConcurrency<T, R>(
  values: readonly T[],
  limit: number,
  mapper: (value: T) => Promise<R>
): Promise<R[]> {
  if (values.length === 0) return [];
  const results = new Array<R>(values.length);
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(Math.max(1, limit), values.length) },
    async () => {
      while (cursor < values.length) {
        const index = cursor;
        cursor += 1;
        results[index] = await mapper(values[index]);
      }
    }
  );
  await Promise.all(workers);
  return results;
}

async function fetchMetadataJson(
  uri: string,
  options: LoadOwnedAvatarsOptions
): Promise<unknown | null> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") return null;

  for (const url of avatarAssetUrlCandidates(uri, options.ipfsGateway)) {
    try {
      const response = await fetchImpl(url, {
        headers: { accept: "application/json" },
      });
      if (response.ok) return await response.json();
    } catch {
      // Try the next IPFS gateway; one broken metadata document is isolated.
    }
  }
  return null;
}

function metadataConcurrency(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_METADATA_CONCURRENCY;
  }
  return Math.max(1, Math.floor(value));
}

/**
 * Load every renderable avatar NFT currently held by `wallet`.
 *
 * The loader performs one parsed SPL-token scan, batched Metaplex metadata
 * account reads (100/account RPC limit), then bounded off-chain JSON fetches.
 * Non-NFT token accounts, NFTs without metadata, malformed JSON and NFTs with
 * no compatible 3D model are omitted. RPC failures still reject so callers can
 * distinguish an unavailable wallet/cluster from a genuinely empty roster.
 */
export async function loadOwnedAvatars(
  connection: Connection,
  wallet: PublicKey | string,
  options: LoadOwnedAvatarsOptions = {}
): Promise<EkzaAvatar[]> {
  const ownerKey = typeof wallet === "string" ? new PublicKey(wallet) : wallet;
  const owner = ownerKey.toBase58();
  const response = await connection.getParsedTokenAccountsByOwner(ownerKey, {
    programId: AVATAR_TOKEN_PROGRAM_ID,
  });
  const mints = extractOwnedNftMints(response.value);
  if (mints.length === 0) return [];

  const mintKeys = mints.map((mint) => new PublicKey(mint));
  const metadataKeys = mintKeys.map(avatarMetadataPda);
  const candidates: MetadataCandidate[] = [];

  for (let start = 0; start < metadataKeys.length; start += RPC_METADATA_BATCH) {
    const keys = metadataKeys.slice(start, start + RPC_METADATA_BATCH);
    const accounts = await connection.getMultipleAccountsInfo(keys);
    accounts.forEach((account, index) => {
      if (!account?.data) return;
      const head = decodeMetaplexMetadataHead(account.data);
      if (!head?.uri) return;
      candidates.push({ mint: mints[start + index], head });
    });
  }

  const decoded = await mapWithConcurrency(
    candidates,
    metadataConcurrency(options.metadataConcurrency),
    async ({ mint, head }): Promise<EkzaAvatar | null> => {
      const metadata = await fetchMetadataJson(head.uri, options);
      if (!metadata) return null;
      const modelUri = findAvatarModelUri(metadata);
      const modelUrl = resolveAvatarAssetUrl(modelUri, options.ipfsGateway);
      if (!modelUrl) return null;
      const metadataName = cleanString(record(metadata)?.name);
      return {
        mint,
        owner,
        seed: mint,
        name: metadataName || head.name || mint,
        modelUrl,
        traits: parseAvatarTraits(metadata),
      };
    }
  );

  return decoded.filter((avatar): avatar is EkzaAvatar => avatar !== null);
}
