/**
 * @ekza/stellar-sdk — build web apps on top of Ekza / Stellar universes.
 *
 * The default entry is pure TypeScript with zero runtime dependencies: the
 * provably-fair roll engine, universe-manifest loading, skin / IPFS resolution,
 * Metaplex-style item metadata, and hand-rolled Borsh decoders for the arena
 * registry (raw JSON-RPC over `fetch`, offline-safe).
 *
 * On-chain PDA derivations and `fetchEquippedSet` live in the
 * `@ekza/stellar-sdk/web3` subpath. Wallet-owned avatar NFT decoding lives in
 * `@ekza/stellar-sdk/avatars`. Both peer-depend on `@solana/web3.js`.
 */

export * from "./types";
export * from "./affix";
export * from "./universe";
export * from "./assets";
export * from "./metadata";
export * from "./chain";
