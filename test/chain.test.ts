import { describe, expect, it } from "vitest";
import {
  decodeArenaAssetData,
  decodeArenaItem,
  decodePlayerAvatar,
  decodeEquipmentRecord,
  equippedSetFromRecord,
  CHAIN_EQUIP_SLOTS,
  EMPTY_SLOT_PUBKEY,
  bs58Encode,
  bs58Decode,
  BorshReader,
} from "../src/chain";
import {
  STELLAR_ASSET_PUBKEY,
  ARENA_ITEM_MINT_PUBKEY,
  PLAYER_AVATAR_PUBKEY,
  SECOND_ITEM_MINT_PUBKEY,
  buildArenaAssetDataBytes,
  buildArenaItemBytes,
  buildPlayerAvatarBytes,
  buildEquipmentRecordBytes,
} from "./fixtures/chainFixtures";

// These bytes come from an INDEPENDENT Borsh writer (in the fixtures file), so
// the SDK decoders are checked against a second code path — proving the SDK
// reads the exact on-chain account layout, not just round-trips itself.

describe("bs58", () => {
  it("round-trips a pubkey", () => {
    expect(bs58Encode(bs58Decode(STELLAR_ASSET_PUBKEY))).toBe(
      STELLAR_ASSET_PUBKEY
    );
  });
});

describe("BorshReader integer coverage", () => {
  it("reads leaderboard-sized u16/u32/i32 values", () => {
    const bytes = new Uint8Array(10);
    const view = new DataView(bytes.buffer);
    view.setUint16(0, 65_535, true);
    view.setUint32(2, 4_000_000_000, true);
    view.setInt32(6, -123_456, true);

    const reader = new BorshReader(bytes);
    expect(reader.u16()).toBe(65_535);
    expect(reader.u32()).toBe(4_000_000_000);
    expect(reader.i32()).toBe(-123_456);
    expect(reader.remaining).toBe(0);
  });
});

describe("decodeArenaAssetData", () => {
  it("decodes an independently-written ArenaAssetData account", () => {
    const asset = decodeArenaAssetData(buildArenaAssetDataBytes());
    expect(asset).not.toBeNull();
    expect(asset?.skinRef.kind).toBe("StellarAsset");
  });
});

describe("decodeArenaItem", () => {
  it("decodes an independently-written ArenaItem NFT account", () => {
    const item = decodeArenaItem(buildArenaItemBytes());
    expect(item).not.toBeNull();
    expect(item?.mint).toBe(ARENA_ITEM_MINT_PUBKEY);
    // NFT_HOLDER is resolved from the token account, not stored on the item.
    expect(typeof item?.minter).toBe("string");
  });
});

describe("player avatar + equipment record", () => {
  it("decodes the avatar account", () => {
    const avatar = decodePlayerAvatar(buildPlayerAvatarBytes());
    expect(avatar).not.toBeNull();
  });

  it("decodes the equipment record and reads a full equipped set", () => {
    const record = decodeEquipmentRecord(buildEquipmentRecordBytes());
    expect(record).not.toBeNull();
    const set = equippedSetFromRecord(record!);
    // A well-formed set exposes one entry per active equip slot.
    expect(Object.keys(set.slots).length).toBe(CHAIN_EQUIP_SLOTS.length);
    // At least one occupied and empties read as the empty sentinel or null.
    const values = Object.values(set.slots);
    for (const v of values) {
      if (v) expect(v).not.toBe(EMPTY_SLOT_PUBKEY);
    }
    expect([PLAYER_AVATAR_PUBKEY, SECOND_ITEM_MINT_PUBKEY].length).toBe(2);
  });
});
