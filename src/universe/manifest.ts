/**
 * The universe manifest contract.
 *
 * A universe (a curated pack of avatars + item skins authored on Solana
 * Stellar) exports a single JSON manifest that any web app can load to render
 * the pack. The manifest is produced creator-side (see
 * `solana-stellar/univerces/<pack>/export-arena-manifest.js`) in two modes:
 *
 *   - "mock" mode — art + stats only, no on-chain addresses yet.
 *   - on-chain mode — each entry additionally carries its `stellarAddress`
 *     (the Stellar asset pubkey) and/or `ipfsHash`, plus the universe-level
 *     `endpoint` / `programId` used at deployment.
 *
 * Apps join entries on `id` and upgrade Builtin skins to StellarAsset/Ipfs
 * refs when the on-chain fields are present.
 */

import type { Slot, Stats } from "../types";

export type UniverseAvatarEntry = {
  id: string;
  name: string;
  faction?: string;
  /** Portrait art URL/path (relative paths resolve against the manifest URL). */
  portrait?: string;
  /** Stellar asset pubkey once the pack is deployed on-chain. */
  stellarAddress?: string;
  /** IPFS CID of the entity art/metadata once pinned. */
  ipfsHash?: string;
};

export type UniverseModifierEntry = {
  id: string;
  name: string;
  slot: Slot;
  rarity: string;
  /** Icon art URL/path (relative paths resolve against the manifest URL). */
  icon?: string;
  statsDelta?: Stats;
  element?: string;
  stellarAddress?: string;
  ipfsHash?: string;
};

export type UniverseManifest = {
  version: number;
  /** Universe slug, e.g. `wotori-studio-starter-pack`. */
  universe: string;
  /** Authoring source, e.g. `solana-stellar`. */
  source?: string;
  /** True when exported without a deployment (no on-chain addresses). */
  mock?: boolean;
  /** Stellar universe account (on-chain mode). */
  stellarUniverse?: string;
  /** RPC endpoint the pack was deployed against (on-chain mode). */
  endpoint?: string;
  /** Solana Stellar program id (on-chain mode). */
  programId?: string;
  generatedAt?: string;
  avatars: UniverseAvatarEntry[];
  modifiers: UniverseModifierEntry[];
};

/** Parse + validate unknown JSON into a `UniverseManifest`. Throws on shape
 *  violations so a bad manifest URL fails loudly instead of rendering junk. */
export function parseUniverseManifest(json: unknown): UniverseManifest {
  if (typeof json !== "object" || json === null) {
    throw new Error("universe manifest: not a JSON object");
  }
  const raw = json as Record<string, unknown>;
  if (typeof raw.version !== "number") {
    throw new Error("universe manifest: missing numeric `version`");
  }
  if (typeof raw.universe !== "string" || raw.universe.length === 0) {
    throw new Error("universe manifest: missing `universe` slug");
  }
  const avatars = Array.isArray(raw.avatars) ? raw.avatars : [];
  const modifiers = Array.isArray(raw.modifiers) ? raw.modifiers : [];
  for (const entry of [...avatars, ...modifiers]) {
    const e = entry as Record<string, unknown>;
    if (typeof e?.id !== "string" || typeof e?.name !== "string") {
      throw new Error("universe manifest: entry missing `id`/`name`");
    }
  }
  return {
    ...(raw as object),
    version: raw.version,
    universe: raw.universe,
    avatars: avatars as UniverseAvatarEntry[],
    modifiers: modifiers as UniverseModifierEntry[],
  } as UniverseManifest;
}

export type LoadUniverseManifestOptions = {
  /** Injectable fetch (tests / custom runtimes). Defaults to global fetch. */
  fetchImpl?: typeof fetch;
};

/**
 * Fetch + parse a universe manifest from a URL (http(s), relative path in the
 * browser, or `file://` in Node ≥18 via a caller-supplied fetchImpl).
 */
export async function loadUniverseManifest(
  url: string,
  options: LoadUniverseManifestOptions = {}
): Promise<UniverseManifest> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const res = await fetchImpl(url);
  if (!res.ok) {
    throw new Error(`universe manifest: ${url} -> HTTP ${res.status}`);
  }
  return parseUniverseManifest(await res.json());
}

/**
 * Resolve an entry's art path against the manifest URL, so manifests can ship
 * relative art paths (`/starter-pack/foo.png`) that work from any origin.
 * Absolute URLs and data: URIs pass through untouched.
 */
export function resolveManifestAsset(
  path: string | undefined,
  manifestUrl?: string
): string {
  if (!path) return "";
  if (/^(https?:|data:|ipfs:)/i.test(path) || !manifestUrl) return path;
  try {
    return new URL(path, manifestUrl).toString();
  } catch {
    return path;
  }
}
