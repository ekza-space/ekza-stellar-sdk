/**
 * `@ekza/stellar-sdk/web3` — helpers that need `@solana/web3.js` (an OPTIONAL
 * peer dependency): program ids as `PublicKey`s, PDA derivations, and the
 * equipped-set read. Import this subpath only when @solana/web3.js is
 * installed; the core entry (`@ekza/stellar-sdk`) stays dependency-free.
 *
 * Nothing here touches the network at import time — the derivations are pure
 * crypto and `fetchEquippedSet` takes the caller's `Connection`.
 */

import {
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  SYSVAR_SLOT_HASHES_PUBKEY,
  type Connection,
} from "@solana/web3.js";
import {
  DEFAULT_ARENA_PROGRAM_ID,
  decodeEquipmentRecord,
  decodePlayerAvatar,
  equippedSetFromLegacyAvatar,
  equippedSetFromRecord,
  type EquippedSet,
} from "./chain/arenaRegistry";

export { SYSVAR_RENT_PUBKEY, SYSVAR_SLOT_HASHES_PUBKEY };
export type { EquippedSet };

/** Metaplex Token Metadata program. */
export const TOKEN_METADATA_PROGRAM_ID = new PublicKey(
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s"
);

/** The Ekza Arena program id (from the bundled IDL). */
export const ARENA_PROGRAM_ID = new PublicKey(DEFAULT_ARENA_PROGRAM_ID);

const enc = new TextEncoder();

/** `["arena_registry"]` — the global counter PDA `mint_arena_item` bumps. */
export function registryPda(programId = ARENA_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync(
    [enc.encode("arena_registry")],
    programId
  )[0];
}

/**
 * `["mint_commit", minter, nonce_le]` — the commit-reveal pending-mint PDA.
 * `nonce` is serialized as a little-endian u64 (Anchor `arg` seed), letting
 * one minter hold many concurrent commits.
 */
export function mintCommitPda(
  minter: PublicKey,
  nonce: bigint,
  programId = ARENA_PROGRAM_ID
): PublicKey {
  const nonceLe = new Uint8Array(8);
  new DataView(nonceLe.buffer).setBigUint64(0, nonce, true);
  return PublicKey.findProgramAddressSync(
    [enc.encode("mint_commit"), minter.toBuffer(), nonceLe],
    programId
  )[0];
}

/** `["arena_item_v1", mint]` — the per-NFT item PDA (1:1 mint↔item). */
export function arenaItemPda(
  mint: PublicKey,
  programId = ARENA_PROGRAM_ID
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [enc.encode("arena_item_v1"), mint.toBuffer()],
    programId
  )[0];
}

/** `["player_avatar_v1", owner]` — the one-per-wallet character PDA. */
export function playerAvatarPda(
  owner: PublicKey,
  programId = ARENA_PROGRAM_ID
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [enc.encode("player_avatar_v1"), owner.toBuffer()],
    programId
  )[0];
}

/**
 * `["equipment", player_avatar]` — the v2 `EquipmentRecord` PDA holding the
 * avatar's full equipped set (7 active named slots, 16 reserved).
 */
export function equipmentRecordPda(
  avatar: PublicKey,
  programId = ARENA_PROGRAM_ID
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [enc.encode("equipment"), avatar.toBuffer()],
    programId
  )[0];
}

/** `["metadata", TM_PROGRAM, mint]` — Metaplex Metadata PDA. */
export function metadataPda(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [enc.encode("metadata"), TOKEN_METADATA_PROGRAM_ID.toBuffer(), mint.toBuffer()],
    TOKEN_METADATA_PROGRAM_ID
  )[0];
}

/** `["metadata", TM_PROGRAM, mint, "edition"]` — Master Edition PDA. */
export function masterEditionPda(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [
      enc.encode("metadata"),
      TOKEN_METADATA_PROGRAM_ID.toBuffer(),
      mint.toBuffer(),
      enc.encode("edition"),
    ],
    TOKEN_METADATA_PROGRAM_ID
  )[0];
}

/**
 * Fetch the avatar's full equipped set — THE battle-relevant read ("what's
 * worn is what counts in a fight"). `avatar` is the `PlayerAvatar` PDA
 * (derive it with `playerAvatarPda(ownerWallet)`).
 *
 * Resolution order:
 *   1. v2 `EquipmentRecord` PDA (`["equipment", avatar]`) — authoritative.
 *   2. Legacy 4-slot `PlayerAvatar.equipped` mirror (pre-v2 avatars).
 *   3. Neither on chain → all-empty set with `source: "none"`.
 *
 * NOTE (holder rule): equipping does not lock the NFT. Before using a slot in
 * a fight, verify the avatar owner still holds the mint's single token
 * (`resolveNftOwner` in the chain module).
 */
export async function fetchEquippedSet(
  connection: Connection,
  avatar: PublicKey,
  programId = ARENA_PROGRAM_ID
): Promise<EquippedSet> {
  const recordInfo = await connection.getAccountInfo(
    equipmentRecordPda(avatar, programId)
  );
  if (recordInfo) {
    return equippedSetFromRecord(
      decodeEquipmentRecord(new Uint8Array(recordInfo.data))
    );
  }
  const avatarInfo = await connection.getAccountInfo(avatar);
  if (avatarInfo) {
    return equippedSetFromLegacyAvatar(
      decodePlayerAvatar(new Uint8Array(avatarInfo.data))
    );
  }
  return {
    slots: {
      Weapon: null,
      Head: null,
      Body: null,
      Gloves: null,
      Boots: null,
      Amulet: null,
      Ring: null,
    },
    source: "none",
  };
}

/**
 * Convenience: derive the avatar PDA from the owner wallet and fetch the
 * equipped set in one call.
 */
export async function fetchEquippedSetForOwner(
  connection: Connection,
  owner: PublicKey,
  programId = ARENA_PROGRAM_ID
): Promise<EquippedSet> {
  return fetchEquippedSet(connection, playerAvatarPda(owner, programId), programId);
}
