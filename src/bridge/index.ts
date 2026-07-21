/**
 * `@ekza/stellar-sdk/bridge` — the cross-world bridge: take a character or item
 * created on Stellar and render it in ANY web app, exactly like Ekza Arena does.
 *
 * Two source paths, one shape:
 *
 *   Stellar universe ─┬─ publish/release ─▶ Arena on-chain registry ─┐
 *                     │                     (ArenaAssetData PDAs)     ├─▶ BridgedAsset ─▶ your app
 *                     └─ curated export ──▶ universe manifest (JSON) ─┘
 *
 *   - {@link loadUniverseFromManifest} — the manifest path. Zero runtime deps.
 *   - {@link loadBridgedAssetsOnchain} — the on-chain path. Reads
 *     `ArenaAssetData` accounts over raw JSON-RPC (`fetch`), no `@solana/web3.js`
 *     required; accepts an rpc url, an `ArenaRegistryConfig`, or a duck-typed
 *     `{ rpcEndpoint }` (so a web3.js `Connection` works without importing it).
 *   - {@link EkzaBridge} — a facade that unifies both sources.
 *
 * Everything is offline-safe: with no RPC configured the on-chain path resolves
 * to `[]` and apps fall back to the manifest / builtin content.
 */

import {
  createArenaRegistryClient,
  type ArenaRegistryConfig,
} from "../chain/arenaRegistry";
import type { ResolveSkinOptions } from "../assets/resolveSkin";
import {
  loadUniverseManifest,
  type LoadUniverseManifestOptions,
} from "../universe/manifest";
import {
  bridgeArenaAssets,
  bridgeManifest,
  type FoldManifestOptions,
  type FoldOnchainOptions,
} from "./fold";
import {
  splitBridged,
  type BridgedAsset,
  type BridgedCharacter,
  type BridgedItem,
} from "./types";

export * from "./types";
export * from "./fold";

// ---------------------------------------------------------------------------
// Manifest path (zero-dep)
// ---------------------------------------------------------------------------

export type LoadUniverseFromManifestOptions = LoadUniverseManifestOptions &
  FoldManifestOptions;

/**
 * Load a universe manifest from a URL and fold every avatar + modifier into the
 * normalized {@link BridgedAsset} shape. The whole path is dependency-free.
 *
 * Relative art paths in the manifest are resolved against `url` automatically
 * (override with `manifestUrl`).
 */
export async function loadUniverseFromManifest(
  url: string,
  options: LoadUniverseFromManifestOptions = {}
): Promise<BridgedAsset[]> {
  const manifest = await loadUniverseManifest(url, {
    fetchImpl: options.fetchImpl,
  });
  return bridgeManifest(manifest, {
    manifestUrl: options.manifestUrl ?? url,
    ipfsGateway: options.ipfsGateway,
  });
}

// ---------------------------------------------------------------------------
// On-chain path
// ---------------------------------------------------------------------------

/** A web3.js `Connection` is duck-typed here to avoid importing the peer dep. */
export type ConnectionLike = { rpcEndpoint: string };

/** Anything the on-chain loader accepts as its RPC source. */
export type OnchainSource = string | ConnectionLike | ArenaRegistryConfig;

function toChainConfig(
  source: OnchainSource,
  programId?: string
): ArenaRegistryConfig {
  if (typeof source === "string") return { rpcUrl: source, programId };
  if ("rpcEndpoint" in source) {
    return { rpcUrl: source.rpcEndpoint, programId };
  }
  return { ...source, programId: programId ?? source.programId };
}

export type LoadBridgedOnchainOptions = FoldOnchainOptions;

/**
 * Read every `ArenaAssetData` account from the Arena registry and fold it into
 * {@link BridgedAsset}s with `provenance.source === "stellar-onchain"`.
 *
 * Accepts an rpc url string, a web3.js-style `{ rpcEndpoint }` connection, or a
 * full `ArenaRegistryConfig`. Offline-safe: resolves to `[]` when no RPC is
 * configured or the endpoint is unreachable, so callers can wire it in
 * unconditionally.
 */
export async function loadBridgedAssetsOnchain(
  source: OnchainSource = {},
  options: LoadBridgedOnchainOptions = {},
  programId?: string
): Promise<BridgedAsset[]> {
  const client = createArenaRegistryClient(toChainConfig(source, programId));
  if (!client.enabled) return [];
  try {
    const accounts = await client.fetchArenaAssets();
    return bridgeArenaAssets(accounts, options);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Unified facade
// ---------------------------------------------------------------------------

export type EkzaBridgeConfig = {
  /** Manifest URL for the curated path (optional). */
  manifestUrl?: string;
  /** On-chain RPC source for the published path (optional). */
  chain?: OnchainSource;
  /** Program id override for the on-chain path. */
  programId?: string;
  /** Universe label stamped on on-chain provenance. */
  universe?: string;
  /** Stellar release account, when known (on-chain provenance). */
  release?: string;
  /** Skin resolution knobs shared by both paths. */
  skin?: ResolveSkinOptions;
  /** IPFS gateway base for manifest art. */
  ipfsGateway?: string;
  /** Injectable fetch (tests / custom runtimes). */
  fetchImpl?: typeof fetch;
};

/**
 * One facade over both source paths: "give me everything playable from this
 * universe, whether it was published as an on-chain release or curated in a
 * manifest." On-chain assets take precedence over a manifest entry with the
 * same `kind:id` (the published release is the source of truth).
 */
export class EkzaBridge {
  constructor(private readonly config: EkzaBridgeConfig = {}) {}

  /** Load the curated manifest path only ([] when no `manifestUrl`). */
  async loadManifest(): Promise<BridgedAsset[]> {
    if (!this.config.manifestUrl) return [];
    return loadUniverseFromManifest(this.config.manifestUrl, {
      fetchImpl: this.config.fetchImpl,
      ipfsGateway: this.config.ipfsGateway,
    });
  }

  /** Load the on-chain published path only ([] when no chain source). */
  async loadOnchain(): Promise<BridgedAsset[]> {
    if (this.config.chain === undefined) return [];
    return loadBridgedAssetsOnchain(
      this.config.chain,
      {
        universe: this.config.universe,
        release: this.config.release,
        skin: this.config.skin,
      },
      this.config.programId
    );
  }

  /** Everything playable from both sources, merged (on-chain wins on id clash). */
  async loadAll(): Promise<BridgedAsset[]> {
    const [manifest, onchain] = await Promise.all([
      this.loadManifest(),
      this.loadOnchain(),
    ]);
    return mergeBridged(manifest, onchain);
  }

  /** All bridged characters/avatars from both sources. */
  async characters(): Promise<BridgedCharacter[]> {
    return splitBridged(await this.loadAll()).characters;
  }

  /** All bridged items/modifiers from both sources. */
  async items(): Promise<BridgedItem[]> {
    return splitBridged(await this.loadAll()).items;
  }
}

/** Convenience constructor for {@link EkzaBridge}. */
export function createEkzaBridge(config: EkzaBridgeConfig = {}): EkzaBridge {
  return new EkzaBridge(config);
}

/**
 * Merge bridged lists de-duplicated by `kind:id`. Later lists win, so callers
 * pass the authoritative source (on-chain releases) last.
 */
export function mergeBridged(...lists: BridgedAsset[][]): BridgedAsset[] {
  const byKey = new Map<string, BridgedAsset>();
  for (const list of lists) {
    for (const asset of list) byKey.set(`${asset.kind}:${asset.id}`, asset);
  }
  return [...byKey.values()];
}
