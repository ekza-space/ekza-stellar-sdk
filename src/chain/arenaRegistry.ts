/**
 * READ-ONLY Solana client for the Ekza Arena on-chain registry.
 *
 * This is the missing "read hop" in the demo payoff: create on Stellar → show
 * as a skin in Arena. It fetches `ArenaAssetData` (and `ArenaItem`) PDAs via a
 * JSON-RPC `getProgramAccounts` call filtered by the Anchor account
 * discriminator, then Borsh-decodes them by hand (see `borsh.ts` for why we
 * avoid the heavy `@solana/web3.js` / anchor dependency tree).
 *
 * GRACEFUL DEGRADATION (critical): every network entry point is gated behind
 * an RPC url (explicit config or `EKZA_ARENA_RPC` / `NEXT_PUBLIC_ARENA_RPC`
 * env). With no RPC configured the client reports `enabled === false` and the
 * fetch helpers resolve to `[]`, so apps and tests work fully offline against
 * builtin/local content. The decoders themselves are pure and unit-tested
 * from fixtures with no network.
 */

import idl from "./idl/solana_ekza_arena.json";
import { BorshReader, base64Decode, bs58Encode } from "./borsh";

// ---------------------------------------------------------------------------
// Decoded account shapes (mirror the IDL types)
// ---------------------------------------------------------------------------

/** On-chain `ItemSkin` enum (spec §2/§7) — cosmetic only, zero balance. */
export type ChainItemSkin =
  | { kind: "Ipfs"; cid: string }
  | { kind: "StellarAsset"; asset: string }
  | { kind: "Builtin"; id: number };

export type ChainStats = {
  hp: number;
  attack: number;
  armor: number;
  speed: number;
};

export type ChainAffix = {
  kind: number;
  value: number;
  element: number;
};

/** On-chain `Socket { kind: u8, value: i16 }` (spec §12.3, forward-compat). */
export type ChainSocket = {
  kind: number;
  value: number;
};

export const ARENA_CARD_KINDS = ["Avatar", "Modifier"] as const;
export type ArenaCardKind = (typeof ARENA_CARD_KINDS)[number];

// On-chain `ArenaRarity` enum VARIANT order (index === Borsh enum tag). This is
// NOT the affix roll-table order — `Mythic` (v4, spec §12.2) is variant id 5.
export const ARENA_RARITIES = [
  "Common",
  "Rare",
  "Legendary",
  "Unique",
  "Epic",
  "Mythic",
] as const;
export type ChainRarity = (typeof ARENA_RARITIES)[number];

export const ARENA_ELEMENTS = ["None", "Fire", "Ice", "Poison", "Holy"] as const;
export type ChainElement = (typeof ARENA_ELEMENTS)[number];

export const ARENA_BASE_TYPES = ["Weapon", "Head", "Armor", "Charm"] as const;
export type ChainBaseType = (typeof ARENA_BASE_TYPES)[number];

// ---------------------------------------------------------------------------
// v2 equip slots ("Lineage tribute") — order mirrors the on-chain EQUIP_SLOT_*
// constants AND the domain `EQUIPMENT_SLOTS` exactly. Index === slot id passed
// to `equip_item_v2` / `unequip_item_v2`.
// ---------------------------------------------------------------------------

export const CHAIN_EQUIP_SLOTS = [
  "Weapon",
  "Head",
  "Body",
  "Gloves",
  "Boots",
  "Amulet",
  "Ring",
] as const;
export type ChainEquipSlot = (typeof CHAIN_EQUIP_SLOTS)[number];

/** Physical slots reserved in the on-chain `EquipmentRecord` (7 active + 9 spare). */
export const EQUIPMENT_RECORD_SLOTS = 16;

/**
 * On-chain slot-compatibility rule (mirror of `ArenaBaseType::allowed_in_equip_slot`):
 * Weapon→Weapon, Head→Head, Armor→Body/Gloves/Boots, Charm→Amulet/Ring.
 */
export const SLOT_ALLOWED_BASE_TYPE: Record<ChainEquipSlot, ChainBaseType> = {
  Weapon: "Weapon",
  Head: "Head",
  Body: "Armor",
  Gloves: "Armor",
  Boots: "Armor",
  Amulet: "Charm",
  Ring: "Charm",
};

/** The all-zero pubkey an empty equip slot serializes as. */
export const EMPTY_SLOT_PUBKEY = "11111111111111111111111111111111";

/** Decoded `PlayerAvatar` account (legacy 4-slot `equipped` mirror included). */
export type PlayerAvatar = {
  owner: string;
  avatarAsset: string;
  name: string;
  skinRef: ChainItemSkin;
  /** Bit N = `ArenaBaseType::slot_index()` N (Weapon/Head/Armor/Charm). */
  slotMask: number;
  /** Legacy 4-slot equip mirror, indexed by `ArenaBaseType::slot_index()`. */
  equipped: string[];
  bump: number;
};

/** Decoded `EquipmentRecord` account — the avatar's full equipped set. */
export type EquipmentRecord = {
  /** The `PlayerAvatar` PDA this record belongs to. */
  avatar: string;
  /** The avatar's owner wallet. */
  owner: string;
  /** 16 slots (base58 mints; `EMPTY_SLOT_PUBKEY` = empty). 0..6 active. */
  slots: string[];
  bump: number;
};

/**
 * The typed battle-relevant read: mint per named slot (null = empty).
 * `source` says which account produced it: the v2 `EquipmentRecord`, the
 * legacy 4-slot avatar mirror, or nothing on chain at all.
 *
 * HOLDER RULE (same as `ArenaItem.minter` vs owner): equipping does not lock
 * the NFT — treat a slot as valid only while the avatar owner still holds the
 * mint's single token (`resolveNftOwner`).
 */
export type EquippedSet = {
  slots: Record<ChainEquipSlot, string | null>;
  source: "record" | "legacy" | "none";
};

/** Decoded `ArenaAssetData` account. */
export type ArenaAssetData = {
  metadataIpfsHash: string;
  creator: string;
  index: bigint;
  cardKind: ArenaCardKind;
  archetypeId: string;
  baseStats: ChainStats;
  statDelta: ChainStats;
  slotMask: number;
  rarity: ChainRarity;
  element: ChainElement;
  skillIds: string[];
  skinRef: ChainItemSkin;
  bump: number;
};

/** Decoded `ArenaItem` account (seed-rolled item, spec §11.2).
 *
 * The PDA is seeded by the NFT `mint` (1:1 mint↔item). `minter` is the ORIGINAL
 * creator only — it is NOT the owner. Ownership is the current token holder of
 * `mint`, resolved off-chain (`resolveNftOwner`).
 */
export type ArenaItem = {
  seed: bigint;
  baseType: ChainBaseType;
  tier: number;
  rarity: ChainRarity;
  affixes: ChainAffix[];
  skinRef: ChainItemSkin;
  /** Original creator. NOT the owner — never use this for ownership. */
  minter: string;
  /** The SPL mint of the tradeable NFT this item is bound to (1:1). */
  mint: string;
  index: bigint;
  /** Sharpening level (spec §12.3). 0 on every fresh mint until v5 `sharpen_item`. */
  enhanceLevel: number;
  /** Gem sockets (spec §12.3). Empty on every fresh mint until v5 `socket_gem`. */
  sockets: ChainSocket[];
  bump: number;
};

/** An `ArenaItem` paired with its resolved current NFT holder (the owner). */
export type OwnedArenaItem = DecodedAccount<ArenaItem> & {
  /** Current token holder of `data.mint` (base58), or null if unresolved. */
  owner: string | null;
};

export type DecodedAccount<T> = {
  /** Account pubkey (base58). */
  pubkey: string;
  data: T;
};

// ---------------------------------------------------------------------------
// Discriminators (from the IDL `accounts[].discriminator`)
// ---------------------------------------------------------------------------

type IdlAccount = { name: string; discriminator: number[] };
const IDL_ACCOUNTS = (idl as { accounts: IdlAccount[] }).accounts;

function discriminatorFor(name: string): Uint8Array {
  const entry = IDL_ACCOUNTS.find((account) => account.name === name);
  if (!entry) throw new Error(`IDL has no account named ${name}`);
  return Uint8Array.from(entry.discriminator);
}

export const ARENA_ASSET_DATA_DISCRIMINATOR = discriminatorFor("ArenaAssetData");
export const ARENA_ITEM_DISCRIMINATOR = discriminatorFor("ArenaItem");
export const PLAYER_AVATAR_DISCRIMINATOR = discriminatorFor("PlayerAvatar");
export const EQUIPMENT_RECORD_DISCRIMINATOR =
  discriminatorFor("EquipmentRecord");

/** Default program id (Anchor.toml localnet `solana_ekza_arena`). */
export const DEFAULT_ARENA_PROGRAM_ID =
  (idl as { address?: string }).address ??
  "D3a99Wj3eLLn4jbXU5rLDbaFT6giQiUbmcPkiyQSM8iZ";

// ---------------------------------------------------------------------------
// Borsh decoders (layout straight from the IDL)
// ---------------------------------------------------------------------------

function readStats(reader: BorshReader): ChainStats {
  return {
    hp: reader.i16(),
    attack: reader.i16(),
    armor: reader.i16(),
    speed: reader.i16(),
  };
}

function readItemSkin(reader: BorshReader): ChainItemSkin {
  const variant = reader.enumIndex();
  switch (variant) {
    case 0:
      return { kind: "Ipfs", cid: reader.string() };
    case 1:
      return { kind: "StellarAsset", asset: reader.pubkey() };
    case 2:
      return { kind: "Builtin", id: reader.u8() };
    default:
      throw new Error(`unknown ItemSkin variant ${variant}`);
  }
}

function indexEnum<T extends readonly string[]>(
  table: T,
  variant: number,
  label: string
): T[number] {
  const name = table[variant];
  if (name === undefined) throw new Error(`unknown ${label} variant ${variant}`);
  return name;
}

/** Decode an `ArenaAssetData` account body (8-byte discriminator stripped). */
export function decodeArenaAssetData(bytes: Uint8Array): ArenaAssetData {
  const reader = new BorshReader(bytes);
  reader.skip(8); // anchor discriminator
  const metadataIpfsHash = reader.string();
  const creator = reader.pubkey();
  const index = reader.u64();
  const cardKind = indexEnum(ARENA_CARD_KINDS, reader.enumIndex(), "ArenaCardKind");
  const archetypeId = reader.string();
  const baseStats = readStats(reader);
  const statDelta = readStats(reader);
  const slotMask = reader.u8();
  const rarity = indexEnum(ARENA_RARITIES, reader.enumIndex(), "ArenaRarity");
  const element = indexEnum(ARENA_ELEMENTS, reader.enumIndex(), "ArenaElement");
  const skillIds = reader.vec((r) => r.string());
  const skinRef = readItemSkin(reader);
  const bump = reader.u8();
  return {
    metadataIpfsHash,
    creator,
    index,
    cardKind,
    archetypeId,
    baseStats,
    statDelta,
    slotMask,
    rarity,
    element,
    skillIds,
    skinRef,
    bump,
  };
}

/** Decode an `ArenaItem` account body (8-byte discriminator stripped). */
export function decodeArenaItem(bytes: Uint8Array): ArenaItem {
  const reader = new BorshReader(bytes);
  reader.skip(8);
  const seed = reader.u64();
  const baseType = indexEnum(ARENA_BASE_TYPES, reader.enumIndex(), "ArenaBaseType");
  const tier = reader.u8();
  const rarity = indexEnum(ARENA_RARITIES, reader.enumIndex(), "ArenaRarity");
  const affixes = reader.vec<ChainAffix>((r) => ({
    kind: r.u8(),
    value: r.i16(),
    element: r.u8(),
  }));
  const skinRef = readItemSkin(reader);
  const minter = reader.pubkey();
  const mint = reader.pubkey();
  const index = reader.u64();
  // v4 forward-compat fields (spec §12.3) — appended before `bump`.
  const enhanceLevel = reader.u8();
  const sockets = reader.vec<ChainSocket>((r) => ({
    kind: r.u8(),
    value: r.i16(),
  }));
  const bump = reader.u8();
  return {
    seed,
    baseType,
    tier,
    rarity,
    affixes,
    skinRef,
    minter,
    mint,
    index,
    enhanceLevel,
    sockets,
    bump,
  };
}

/** Decode a `PlayerAvatar` account body (8-byte discriminator stripped). */
export function decodePlayerAvatar(bytes: Uint8Array): PlayerAvatar {
  const reader = new BorshReader(bytes);
  reader.skip(8);
  const owner = reader.pubkey();
  const avatarAsset = reader.pubkey();
  const name = reader.string();
  const skinRef = readItemSkin(reader);
  const slotMask = reader.u8();
  const equipped: string[] = [];
  for (let i = 0; i < 4; i++) equipped.push(reader.pubkey());
  const bump = reader.u8();
  return { owner, avatarAsset, name, skinRef, slotMask, equipped, bump };
}

/** Decode an `EquipmentRecord` account body (8-byte discriminator stripped). */
export function decodeEquipmentRecord(bytes: Uint8Array): EquipmentRecord {
  const reader = new BorshReader(bytes);
  reader.skip(8);
  const avatar = reader.pubkey();
  const owner = reader.pubkey();
  const slots: string[] = [];
  for (let i = 0; i < EQUIPMENT_RECORD_SLOTS; i++) slots.push(reader.pubkey());
  const bump = reader.u8();
  return { avatar, owner, slots, bump };
}

function emptyEquippedSlots(): Record<ChainEquipSlot, string | null> {
  return {
    Weapon: null,
    Head: null,
    Body: null,
    Gloves: null,
    Boots: null,
    Amulet: null,
    Ring: null,
  };
}

/** Fold a decoded `EquipmentRecord` into the typed named-slot set. */
export function equippedSetFromRecord(record: EquipmentRecord): EquippedSet {
  const slots = emptyEquippedSlots();
  CHAIN_EQUIP_SLOTS.forEach((slot, index) => {
    const mint = record.slots[index];
    if (mint && mint !== EMPTY_SLOT_PUBKEY) slots[slot] = mint;
  });
  return { slots, source: "record" };
}

/**
 * Fallback for avatars that never touched the v2 instructions: map the legacy
 * 4-slot mirror onto the named slots (Weapon→Weapon, Head→Head, Armor→Body,
 * Charm→Amulet — the canonical slot of each item class).
 */
export function equippedSetFromLegacyAvatar(avatar: PlayerAvatar): EquippedSet {
  const slots = emptyEquippedSlots();
  const legacyToSlot: ChainEquipSlot[] = ["Weapon", "Head", "Body", "Amulet"];
  legacyToSlot.forEach((slot, index) => {
    const mint = avatar.equipped[index];
    if (mint && mint !== EMPTY_SLOT_PUBKEY) slots[slot] = mint;
  });
  return { slots, source: "legacy" };
}

// ---------------------------------------------------------------------------
// RPC client + env gating
// ---------------------------------------------------------------------------

export type ArenaRegistryConfig = {
  /** JSON-RPC endpoint. When falsy the client is disabled (offline). */
  rpcUrl?: string;
  /** Program id (base58). Defaults to the IDL address. */
  programId?: string;
};

type RpcAccount = {
  pubkey: string;
  account: { data: [string, string] };
};

function readEnv(name: string): string | undefined {
  // Guarded for browser runtimes where process.env may be absent/sparse.
  const value =
    typeof process !== "undefined" ? process.env?.[name] : undefined;
  return value && value.length > 0 ? value : undefined;
}

/**
 * Resolve config from explicit args, falling back to env vars — the generic
 * `EKZA_ARENA_*` names first, then the `NEXT_PUBLIC_*` names Next.js apps
 * inline into client bundles.
 */
export function resolveArenaConfig(
  config: ArenaRegistryConfig = {}
): { rpcUrl?: string; programId: string; enabled: boolean } {
  const rpcUrl =
    config.rpcUrl ??
    readEnv("EKZA_ARENA_RPC") ??
    readEnv("NEXT_PUBLIC_ARENA_RPC");
  const programId =
    config.programId ??
    readEnv("EKZA_ARENA_PROGRAM_ID") ??
    readEnv("NEXT_PUBLIC_ARENA_PROGRAM_ID") ??
    DEFAULT_ARENA_PROGRAM_ID;
  return { rpcUrl, programId, enabled: Boolean(rpcUrl) };
}

export type ArenaRegistryClient = {
  readonly enabled: boolean;
  readonly programId: string;
  fetchArenaAssets(): Promise<DecodedAccount<ArenaAssetData>[]>;
  fetchArenaItems(): Promise<DecodedAccount<ArenaItem>[]>;
  /**
   * Resolve the CURRENT owner of an item NFT (spec §11.2): the wallet that
   * holds the supply-1 `mint` token. Returns null when unresolvable (e.g. the
   * mint has no token accounts) or when chain reads are disabled.
   */
  resolveNftOwner(mint: string): Promise<string | null>;
  /**
   * All minted items, each paired with its resolved current holder. This is the
   * full ledger (every `ArenaItem` PDA), annotated with live ownership.
   */
  fetchOwnedArenaItemsAll(): Promise<OwnedArenaItem[]>;
  /**
   * Items the given `wallet` CURRENTLY holds as NFTs (spec §11.2/§11.4). Built
   * from `fetchOwnedArenaItemsAll` filtered to `owner === wallet`. Empty offline.
   */
  fetchOwnedArenaItems(wallet: string): Promise<OwnedArenaItem[]>;
};

async function getProgramAccounts(
  rpcUrl: string,
  programId: string,
  discriminator: Uint8Array,
  fetchImpl: typeof fetch
): Promise<RpcAccount[]> {
  const body = {
    jsonrpc: "2.0",
    id: 1,
    method: "getProgramAccounts",
    params: [
      programId,
      {
        encoding: "base64",
        filters: [
          { memcmp: { offset: 0, bytes: bs58Encode(discriminator) } },
        ],
      },
    ],
  };
  const res = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`RPC ${res.status} ${res.statusText}`);
  const json = (await res.json()) as {
    result?: RpcAccount[];
    error?: { message: string };
  };
  if (json.error) throw new Error(`RPC error: ${json.error.message}`);
  return json.result ?? [];
}

function decodeAll<T>(
  accounts: RpcAccount[],
  decode: (bytes: Uint8Array) => T
): DecodedAccount<T>[] {
  return accounts.map((entry) => ({
    pubkey: entry.pubkey,
    data: decode(base64Decode(entry.account.data[0])),
  }));
}

/** Minimal JSON-RPC POST returning the `result` field (throws on rpc error). */
async function rpcCall<T>(
  rpcUrl: string,
  method: string,
  params: unknown[],
  fetchImpl: typeof fetch
): Promise<T> {
  const res = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC ${res.status} ${res.statusText}`);
  const json = (await res.json()) as {
    result?: T;
    error?: { message: string };
  };
  if (json.error) throw new Error(`RPC error: ${json.error.message}`);
  return json.result as T;
}

/**
 * Resolve the current holder of a supply-1 NFT `mint` (spec §11.2). Two reads:
 *   1. `getTokenLargestAccounts(mint)` → the token account holding the NFT.
 *   2. `getAccountInfo(tokenAccount, jsonParsed)` → `info.owner` (the wallet).
 * Returns null when the mint has no token account or the owner can't be read.
 * Injectable `fetchImpl` keeps it unit-testable with no real network.
 */
export async function resolveNftOwner(
  rpcUrl: string,
  mint: string,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<string | null> {
  const largest = await rpcCall<{
    value?: Array<{ address: string; amount: string }>;
  }>(rpcUrl, "getTokenLargestAccounts", [mint], fetchImpl);
  // Pick the account that actually holds the single token.
  const holder =
    largest.value?.find((entry) => entry.amount === "1") ?? largest.value?.[0];
  if (!holder) return null;

  const info = await rpcCall<{
    value?: {
      data?: { parsed?: { info?: { owner?: string } } };
    };
  }>(
    rpcUrl,
    "getAccountInfo",
    [holder.address, { encoding: "jsonParsed" }],
    fetchImpl
  );
  return info.value?.data?.parsed?.info?.owner ?? null;
}

/**
 * Build a read-only registry client. When no RPC endpoint is configured
 * (env unset and no explicit `rpcUrl`), the client is `enabled === false` and
 * every fetch resolves to `[]` — the offline/degraded path.
 */
export function createArenaRegistryClient(
  config: ArenaRegistryConfig = {},
  fetchImpl: typeof fetch = globalThis.fetch
): ArenaRegistryClient {
  const { rpcUrl, programId, enabled } = resolveArenaConfig(config);

  return {
    enabled,
    programId,
    async fetchArenaAssets() {
      if (!enabled || !rpcUrl) return [];
      const accounts = await getProgramAccounts(
        rpcUrl,
        programId,
        ARENA_ASSET_DATA_DISCRIMINATOR,
        fetchImpl
      );
      return decodeAll(accounts, decodeArenaAssetData);
    },
    async fetchArenaItems() {
      if (!enabled || !rpcUrl) return [];
      const accounts = await getProgramAccounts(
        rpcUrl,
        programId,
        ARENA_ITEM_DISCRIMINATOR,
        fetchImpl
      );
      return decodeAll(accounts, decodeArenaItem);
    },
    async resolveNftOwner(mint: string) {
      if (!enabled || !rpcUrl) return null;
      return resolveNftOwner(rpcUrl, mint, fetchImpl);
    },
    async fetchOwnedArenaItemsAll() {
      if (!enabled || !rpcUrl) return [];
      const items = await this.fetchArenaItems();
      // Resolve the live holder of each item's mint in parallel.
      return Promise.all(
        items.map(async (entry) => ({
          ...entry,
          owner: await resolveNftOwner(rpcUrl, entry.data.mint, fetchImpl).catch(
            () => null
          ),
        }))
      );
    },
    async fetchOwnedArenaItems(wallet: string) {
      if (!enabled || !rpcUrl) return [];
      const all = await this.fetchOwnedArenaItemsAll();
      return all.filter((entry) => entry.owner === wallet);
    },
  };
}

// ---------------------------------------------------------------------------
// Marketplace + display helpers (NFT is standard & tradeable, spec §11.1/§11.5)
// ---------------------------------------------------------------------------

/** Shorten a mint/pubkey for display, e.g. `7xKX…9abZ`. */
export function shortMint(mint: string, lead = 4, tail = 4): string {
  return mint.length > lead + tail + 1
    ? `${mint.slice(0, lead)}…${mint.slice(-tail)}`
    : mint;
}

export type Marketplace = "tensor" | "magiceden";

/**
 * Build a "view on marketplace" URL for a given NFT mint. Since Arena items are
 * standard Metaplex NFTs (spec §11.1) they are tradeable on any Solana
 * marketplace for free. Defaults to Tensor's item URL pattern.
 */
export function marketplaceUrlForMint(
  mint: string,
  marketplace: Marketplace = "tensor"
): string {
  return marketplace === "magiceden"
    ? `https://magiceden.io/item-details/${mint}`
    : `https://www.tensor.trade/item/${mint}`;
}

/**
 * Heuristic: does `mint` look like a real on-chain NFT mint (base58 pubkey)
 * rather than a synthetic local-loot id (e.g. `LOOT-WEAPON-0001`)? Used to gate
 * the marketplace link / owned-NFT badge to chain-backed items only.
 */
export function isNftMint(mint: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint);
}

/** True when a live-chain read is configured (env flag present). */
export function isArenaChainEnabled(config: ArenaRegistryConfig = {}): boolean {
  return resolveArenaConfig(config).enabled;
}
