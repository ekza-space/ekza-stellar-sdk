/**
 * Off-chain NFT metadata builder for minted Ekza items.
 *
 * Produces the JSON a mint flow uploads (IPFS or inline) and passes as the
 * on-chain `uri`. Wallets and marketplaces (Tensor / Magic Eden) read this
 * JSON to DISPLAY the item, so:
 *
 *   - `image` / `animation_url` = the SKIN (Stellar asset / IPFS CID / builtin
 *     art) — skin ≠ stats. A 3D skin (.glb/.gltf) also fills `animation_url`
 *     so marketplaces render the model.
 *   - `attributes` = a mirror of the rolled STATS (rarity, tier, base_type,
 *     each affix, element) so the stats are visible off-chain.
 *
 * Pure + network-free — it only shapes JSON. Uploading is a separate concern
 * (see `assets/ipfs.ts` uploaders).
 */

import type { ItemCard } from "../types";

export type NftMetadataAttribute = {
  trait_type: string;
  value: string | number;
};

export type NftMetadata = {
  name: string;
  symbol: string;
  description: string;
  image: string;
  animation_url?: string;
  attributes: NftMetadataAttribute[];
  properties: {
    category: "image";
    collection: string;
    lore: string;
    files: Array<{
      uri: string;
      type: string;
    }>;
  };
};

/** Default Metaplex `symbol` for Ekza item NFTs (≤ 10 chars). */
export const ARENA_ITEM_SYMBOL = "EKZAITEM";

export type BuildItemMetadataOptions = {
  /** Overrides the derived `name` (e.g. "Ekza Arena Item #12"). */
  name?: string;
  /** Metaplex symbol (defaults to `ARENA_ITEM_SYMBOL`). */
  symbol?: string;
  /** Overrides the derived `description`. */
  description?: string;
};

function isModel(url: string): boolean {
  return /\.(glb|gltf)(\?|#|$)/i.test(url);
}

function trait(
  trait_type: string,
  value: string | number
): NftMetadataAttribute {
  return { trait_type, value };
}

/**
 * Build the off-chain metadata JSON for a rolled Ekza item NFT. The card
 * carries both the rolled stats (`baseType`/`tier`/`rarity`/`affixes`/
 * `element`) and the decoupled `skin`. Ownership/equip/binding state is
 * deliberately EXCLUDED — metadata is static and travels with the NFT across
 * trades.
 */
export function buildItemMetadata(
  item: ItemCard,
  options: BuildItemMetadataOptions = {}
): NftMetadata {
  const skin = item.skin;
  // The skin drives looks; fall back to the card image if no explicit skin.
  const image = skin?.image ?? item.image;
  const animationUrl = isModel(image) ? image : item.animationUrl;

  const name = options.name ?? item.name;
  const symbol = options.symbol ?? ARENA_ITEM_SYMBOL;
  const description =
    options.description ??
    `${item.rarity}${item.baseType ? ` ${item.baseType}` : ""} rolled on-seed${
      item.seed ? ` (${item.seed})` : ""
    }.${skin ? ` Wears the ${skin.label} skin.` : ""}`;

  const attributes: NftMetadataAttribute[] = [
    ...(item.baseType ? [trait("Base Type", item.baseType)] : []),
    trait("Rarity", item.rarity),
    ...(item.tier ? [trait("Tier", item.tier)] : []),
    trait("Slot", item.slot),
    ...(item.element ? [trait("Element", item.element)] : []),
    ...(item.seed ? [trait("Seed", item.seed)] : []),
    // Skin identity (cosmetic) is recorded but kept distinct from stats.
    ...(skin
      ? [trait("Skin", skin.label), trait("Skin Source", skin.source)]
      : []),
    // One trait per rolled affix so the stats surface in marketplaces.
    ...(item.affixes ?? []).map((affix) =>
      trait(`Affix: ${affix.label}`, affix.value)
    ),
    // Upgrade groundwork: mirror enhance level + sockets so today's NFTs are
    // visibly upgrade-ready (no migration when sharpening/sockets land).
    trait("Enhance Level", item.enhanceLevel ?? 0),
    trait("Sockets", `${item.sockets?.length ?? 0}/3`),
    ...(item.sockets ?? []).map((socket, i) =>
      trait(`Socket ${i + 1}`, `kind ${socket.kind} +${socket.value}`)
    ),
    // Folded stat delta (the derived view battle math consumes).
    trait("HP Delta", item.delta.hp),
    trait("Attack Delta", item.delta.attack),
    trait("Armor Delta", item.delta.armor),
    trait("Speed Delta", item.delta.speed),
  ];

  return {
    name,
    symbol,
    description,
    image,
    ...(animationUrl ? { animation_url: animationUrl } : {}),
    attributes,
    properties: {
      category: "image",
      collection: item.collection,
      lore: item.lore,
      files: [
        {
          uri: image,
          type: isModel(image)
            ? "model/gltf-binary"
            : image.endsWith(".svg")
              ? "image/svg+xml"
              : "image/png",
        },
      ],
    },
  };
}
