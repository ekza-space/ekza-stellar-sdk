/**
 * Pure fold helpers: turn a raw source record (a decoded on-chain
 * `ArenaAssetData`, or a manifest avatar/modifier entry) into the normalized
 * {@link BridgedAsset} shape. No I/O here — every function is deterministic and
 * network-free, so the two source paths provably converge on one type.
 */

import type { ItemSkin, Slot } from "../types";
import { slotForBaseType } from "../universe/loot";
import { skinFromManifestEntry } from "../universe/skins";
import { resolveManifestAsset } from "../universe/manifest";
import type {
  UniverseAvatarEntry,
  UniverseManifest,
  UniverseModifierEntry,
} from "../universe/manifest";
import { ipfsUrl } from "../assets/ipfs";
import { resolveSkin, type ResolveSkinOptions } from "../assets/resolveSkin";
import type { AffixBaseType } from "../affix";
import type {
  ArenaAssetData,
  ChainStats,
  DecodedAccount,
} from "../chain/arenaRegistry";
import type {
  BridgedAsset,
  BridgedCharacter,
  BridgedItem,
  BridgedProvenance,
  BridgedSkin,
} from "./types";

/** Base types indexed by `slot_mask` bit / on-chain `ArenaBaseType::slot_index()`. */
const BASE_TYPE_BY_SLOT_BIT: readonly AffixBaseType[] = [
  "Weapon",
  "Head",
  "Armor",
  "Charm",
];

/** First base type flagged in an on-chain `slot_mask` (defaults to Weapon). */
export function baseTypeFromSlotMask(mask: number): AffixBaseType {
  for (let bit = 0; bit < BASE_TYPE_BY_SLOT_BIT.length; bit += 1) {
    if (mask & (1 << bit)) return BASE_TYPE_BY_SLOT_BIT[bit];
  }
  return "Weapon";
}

function toBridgedSkin(skin: ItemSkin): BridgedSkin {
  return { image: skin.image, source: skin.source, ref: skin.ref, label: skin.label };
}

function statsFrom(stats: ChainStats) {
  return {
    hp: stats.hp,
    attack: stats.attack,
    armor: stats.armor,
    speed: stats.speed,
  };
}

// ---------------------------------------------------------------------------
// On-chain path: decoded ArenaAssetData -> BridgedAsset
// ---------------------------------------------------------------------------

export type FoldOnchainOptions = {
  /** Universe label stamped on provenance (on-chain has no manifest slug). */
  universe?: string;
  /** Stellar release account, when the caller knows it. */
  release?: string;
  /** Skin resolution knobs (IPFS gateway, Stellar image resolver, …). */
  skin?: ResolveSkinOptions;
};

/**
 * Fold a decoded `ArenaAssetData` (optionally with its account pubkey) into a
 * {@link BridgedCharacter} (cardKind `Avatar`) or {@link BridgedItem}
 * (cardKind `Modifier`). The `skin_ref` is resolved to a renderable image; the
 * Stellar asset pubkey (when the skin is a `StellarAsset`) is captured in
 * provenance as the cross-world handle.
 */
export function bridgeArenaAsset(
  asset: ArenaAssetData,
  options: FoldOnchainOptions = {},
  arenaAssetPubkey?: string
): BridgedAsset {
  const baseType = baseTypeFromSlotMask(asset.slotMask);
  const skin = resolveSkin(asset.skinRef, baseType, options.skin);
  const provenance: BridgedProvenance = {
    universe: options.universe ?? "ekza-arena",
    source: "stellar-onchain",
    ...(options.release ? { release: options.release } : {}),
    ...(asset.skinRef.kind === "StellarAsset"
      ? { assetPubkey: asset.skinRef.asset }
      : {}),
    ...(arenaAssetPubkey ? { arenaAssetPubkey } : {}),
  };

  const id = asset.archetypeId || `arena-asset-${asset.index.toString()}`;
  const name = asset.archetypeId || `Arena Asset #${asset.index.toString()}`;

  if (asset.cardKind === "Avatar") {
    return {
      kind: "avatar",
      id,
      name,
      rarity: asset.rarity,
      skin: toBridgedSkin(skin),
      slotMask: asset.slotMask,
      archetypeId: asset.archetypeId,
      skillIds: asset.skillIds,
      provenance,
    };
  }

  const item: BridgedItem = {
    kind: "item",
    id,
    name,
    rarity: asset.rarity,
    skin: toBridgedSkin(skin),
    slot: slotForBaseType(baseType) as Slot,
    statsDelta: statsFrom(asset.statDelta),
    baseStats: statsFrom(asset.baseStats),
    archetypeId: asset.archetypeId,
    provenance,
  };
  if (asset.element && asset.element !== "None") item.element = asset.element;
  return item;
}

/** Fold a batch of decoded `ArenaAssetData` accounts (pubkey preserved). */
export function bridgeArenaAssets(
  accounts: DecodedAccount<ArenaAssetData>[],
  options: FoldOnchainOptions = {}
): BridgedAsset[] {
  return accounts.map((entry) =>
    bridgeArenaAsset(entry.data, options, entry.pubkey)
  );
}

// ---------------------------------------------------------------------------
// Manifest path: universe entry -> BridgedAsset
// ---------------------------------------------------------------------------

export type FoldManifestOptions = {
  /** Manifest URL, so relative art paths resolve to absolute URLs. */
  manifestUrl?: string;
  /** IPFS gateway base for `ipfsHash` art. */
  ipfsGateway?: string;
};

/** Build a bridged skin for a manifest avatar (portrait art + on-chain refs). */
function avatarSkin(
  entry: UniverseAvatarEntry,
  options: FoldManifestOptions
): BridgedSkin {
  const image = resolveManifestAsset(entry.portrait, options.manifestUrl);
  if (entry.stellarAddress) {
    return {
      source: "StellarAsset",
      ref: entry.stellarAddress,
      label: entry.name,
      image:
        image ||
        (entry.ipfsHash ? ipfsUrl(entry.ipfsHash, options.ipfsGateway) : ""),
    };
  }
  if (entry.ipfsHash) {
    return {
      source: "Ipfs",
      ref: entry.ipfsHash,
      label: entry.name,
      image: image || ipfsUrl(entry.ipfsHash, options.ipfsGateway),
    };
  }
  return { source: "Builtin", ref: entry.id, label: entry.name, image };
}

/** Fold one manifest avatar entry into a {@link BridgedCharacter}. */
export function bridgeManifestAvatar(
  entry: UniverseAvatarEntry,
  universe: string,
  options: FoldManifestOptions = {}
): BridgedCharacter {
  return {
    kind: "avatar",
    id: entry.id,
    name: entry.name,
    ...(entry.faction ? { faction: entry.faction } : {}),
    skin: avatarSkin(entry, options),
    provenance: {
      universe,
      source: "manifest",
      ...(entry.stellarAddress ? { assetPubkey: entry.stellarAddress } : {}),
    },
  };
}

/** Fold one manifest modifier entry into a {@link BridgedItem}. */
export function bridgeManifestModifier(
  entry: UniverseModifierEntry,
  universe: string,
  options: FoldManifestOptions = {}
): BridgedItem {
  const skin = skinFromManifestEntry(entry, options);
  const item: BridgedItem = {
    kind: "item",
    id: entry.id,
    name: entry.name,
    rarity: entry.rarity,
    skin: toBridgedSkin(skin),
    slot: entry.slot,
    ...(entry.statsDelta ? { statsDelta: entry.statsDelta } : {}),
    provenance: {
      universe,
      source: "manifest",
      ...(entry.stellarAddress ? { assetPubkey: entry.stellarAddress } : {}),
    },
  };
  if (entry.element) item.element = entry.element;
  return item;
}

/** Fold an entire universe manifest into a mixed bridged list. */
export function bridgeManifest(
  manifest: UniverseManifest,
  options: FoldManifestOptions = {}
): BridgedAsset[] {
  const characters = manifest.avatars.map((entry) =>
    bridgeManifestAvatar(entry, manifest.universe, options)
  );
  const items = manifest.modifiers.map((entry) =>
    bridgeManifestModifier(entry, manifest.universe, options)
  );
  return [...characters, ...items];
}
