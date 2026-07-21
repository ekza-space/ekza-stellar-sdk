/**
 * Network-free fixtures for the chain decoder tests.
 *
 * The bytes are produced by a small, INDEPENDENT Borsh writer (below) so the
 * decoder in `borsh.ts`/`arenaRegistry.ts` is checked against a second code
 * path rather than against itself. Layout mirrors the IDL exactly, including
 * the 8-byte Anchor discriminator each account carries.
 */

import { bs58Decode } from "../../src/chain";
import {
  ARENA_ASSET_DATA_DISCRIMINATOR,
  ARENA_ITEM_DISCRIMINATOR,
  EQUIPMENT_RECORD_DISCRIMINATOR,
  PLAYER_AVATAR_DISCRIMINATOR,
} from "../../src/chain";

/** A real Stellar asset pubkey (base58) used by the StellarAsset skin path. */
export const STELLAR_ASSET_PUBKEY =
  "So11111111111111111111111111111111111111112";

/** The NFT mint an `ArenaItem` PDA is seeded by (spec §11.2). */
export const ARENA_ITEM_MINT_PUBKEY =
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/** A wallet that currently holds `ARENA_ITEM_MINT_PUBKEY` (ownership fixture). */
export const NFT_HOLDER_PUBKEY =
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";

/** Independent Borsh writer — intentionally separate from the reader. */
class Writer {
  private chunks: number[] = [];

  u8(value: number): this {
    this.chunks.push(value & 0xff);
    return this;
  }

  i16(value: number): this {
    const buf = new ArrayBuffer(2);
    new DataView(buf).setInt16(0, value, true);
    this.chunks.push(...new Uint8Array(buf));
    return this;
  }

  u32(value: number): this {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setUint32(0, value, true);
    this.chunks.push(...new Uint8Array(buf));
    return this;
  }

  u64(value: bigint): this {
    const buf = new ArrayBuffer(8);
    new DataView(buf).setBigUint64(0, value, true);
    this.chunks.push(...new Uint8Array(buf));
    return this;
  }

  bytes(raw: Uint8Array): this {
    this.chunks.push(...raw);
    return this;
  }

  string(value: string): this {
    const enc = new TextEncoder().encode(value);
    return this.u32(enc.length).bytes(enc);
  }

  pubkey(base58: string): this {
    return this.bytes(bs58Decode(base58));
  }

  stats(s: { hp: number; attack: number; armor: number; speed: number }): this {
    return this.i16(s.hp).i16(s.attack).i16(s.armor).i16(s.speed);
  }

  build(): Uint8Array {
    return Uint8Array.from(this.chunks);
  }
}

const ZERO_PUBKEY = "11111111111111111111111111111111"; // 32 zero bytes

/** ArenaAssetData with a StellarAsset skin (index 7). */
export function buildArenaAssetDataBytes(): Uint8Array {
  return new Writer()
    .bytes(ARENA_ASSET_DATA_DISCRIMINATOR)
    .string("QmFixtureMetaHash") // metadata_ipfs_hash
    .pubkey(ZERO_PUBKEY) // creator
    .u64(7n) // index
    .u8(1) // card_kind = Modifier
    .string("plasma_katana") // archetype_id
    .stats({ hp: 10, attack: 4, armor: 0, speed: 1 }) // base_stats
    .stats({ hp: 0, attack: 2, armor: 0, speed: 0 }) // stat_delta
    .u8(0b0000_0100) // slot_mask
    .u8(1) // rarity = Rare
    .u8(1) // element = Fire
    .u32(2) // skill_ids vec len
    .string("fire_opener")
    .string("quickstep")
    // skin_ref = StellarAsset(pubkey)
    .u8(1)
    .pubkey(STELLAR_ASSET_PUBKEY)
    .u8(254) // bump
    .build();
}

/** ArenaItem with an Ipfs skin and two affixes (index 3). */
export function buildArenaItemBytes(): Uint8Array {
  return new Writer()
    .bytes(ARENA_ITEM_DISCRIMINATOR)
    .u64(0x1234_5678_9abc_def0n) // seed
    .u8(0) // base_type = Weapon
    .u8(2) // tier
    .u8(4) // rarity = Epic
    .u32(2) // affixes vec len
    .u8(1)
    .i16(6)
    .u8(0) // FlatAtk +6
    .u8(4)
    .i16(7)
    .u8(1) // ElementFire +7
    // skin_ref = Ipfs(cid)
    .u8(0)
    .string("bafyFixtureCid")
    .pubkey(ZERO_PUBKEY) // minter (original creator — NOT the owner)
    .pubkey(ARENA_ITEM_MINT_PUBKEY) // mint (the tradeable NFT, spec §11.2)
    .u64(3n) // index
    .u8(0) // enhance_level (spec §12.3 — 0 on fresh mints)
    .u32(0) // sockets vec len (spec §12.3 — empty on fresh mints)
    .u8(253) // bump
    .build();
}

/** The `PlayerAvatar` PDA an `EquipmentRecord` fixture points back to. */
export const PLAYER_AVATAR_PUBKEY =
  "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";

/** A second mint so multiple v2 slots can hold distinct items. */
export const SECOND_ITEM_MINT_PUBKEY =
  "7dHbWXmci3dT8UFYWYZweBLXgycu7Y3iL6trKn1Y7ARj";

/**
 * PlayerAvatar with slotMask 15 and the legacy 4-slot mirror holding a weapon
 * (index 0) and a charm (index 3) — the pre-v2 fallback read.
 */
export function buildPlayerAvatarBytes(): Uint8Array {
  return new Writer()
    .bytes(PLAYER_AVATAR_DISCRIMINATOR)
    .pubkey(NFT_HOLDER_PUBKEY) // owner
    .pubkey(STELLAR_ASSET_PUBKEY) // avatar_asset (any pubkey)
    .string("Wotori the Brave") // name
    .u8(2) // skin_ref = Builtin
    .u8(3) // builtin id
    .u8(15) // slot_mask (all 4 item classes)
    .pubkey(ARENA_ITEM_MINT_PUBKEY) // equipped[0] = Weapon
    .pubkey(ZERO_PUBKEY) // equipped[1] = Head (empty)
    .pubkey(ZERO_PUBKEY) // equipped[2] = Armor (empty)
    .pubkey(SECOND_ITEM_MINT_PUBKEY) // equipped[3] = Charm
    .u8(252) // bump
    .build();
}

/**
 * EquipmentRecord (v2, 16 slots) with Weapon (0), Gloves (3) and Ring (6)
 * occupied — exercises slots that have NO legacy mirror.
 */
export function buildEquipmentRecordBytes(): Uint8Array {
  const writer = new Writer()
    .bytes(EQUIPMENT_RECORD_DISCRIMINATOR)
    .pubkey(PLAYER_AVATAR_PUBKEY) // avatar
    .pubkey(NFT_HOLDER_PUBKEY); // owner
  const slots = new Array<string>(16).fill(ZERO_PUBKEY);
  slots[0] = ARENA_ITEM_MINT_PUBKEY; // Weapon
  slots[3] = SECOND_ITEM_MINT_PUBKEY; // Gloves
  slots[6] = STELLAR_ASSET_PUBKEY; // Ring (any distinct pubkey)
  for (const slot of slots) writer.pubkey(slot);
  return writer.u8(251).build(); // bump
}
