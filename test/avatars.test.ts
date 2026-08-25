import { PublicKey, type Connection } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";
import {
  AVATAR_TOKEN_PROGRAM_ID,
  avatarAssetUrlCandidates,
  decodeMetaplexMetadataHead,
  extractOwnedNftMints,
  findAvatarModelUri,
  loadOwnedAvatars,
  parseAvatarTraits,
} from "../src/avatars";

function key(fill: number): PublicKey {
  return new PublicKey(new Uint8Array(32).fill(fill));
}

function metadataAccount(
  name: string,
  symbol: string,
  uri: string
): Uint8Array {
  const encoder = new TextEncoder();
  const fields = [name, symbol, uri].map((value) => encoder.encode(value));
  const length = 1 + 32 + 32 + fields.reduce((sum, field) => sum + 4 + field.length, 0);
  const bytes = new Uint8Array(length);
  bytes[0] = 4; // MetadataV1 key; the fixed pubkeys can remain zeroed.
  const view = new DataView(bytes.buffer);
  let offset = 1 + 32 + 32;
  for (const field of fields) {
    view.setUint32(offset, field.length, true);
    offset += 4;
    bytes.set(field, offset);
    offset += field.length;
  }
  return bytes;
}

function parsedTokenAccount(
  mint: string,
  amount = "1",
  decimals = 0
) {
  return {
    account: {
      data: {
        parsed: {
          info: { mint, tokenAmount: { amount, decimals } },
        },
      },
    },
  };
}

describe("avatar metadata parsing", () => {
  it("decodes the Metaplex name, symbol and URI prefix safely", () => {
    const bytes = metadataAccount(
      "  Wotori Avatar\0\0 ",
      " AVA ",
      " ipfs://QmMetadata "
    );
    expect(decodeMetaplexMetadataHead(bytes)).toEqual({
      name: "Wotori Avatar",
      symbol: "AVA",
      uri: "ipfs://QmMetadata",
    });
    expect(decodeMetaplexMetadataHead(bytes.subarray(0, 70))).toBeNull();
  });

  it("prefers an explicitly typed model file over animation_url", () => {
    expect(
      findAvatarModelUri({
        animation_url: "https://cdn.example/fallback.glb",
        properties: {
          files: [
            { uri: "cover.png", type: "image/png" },
            { uri: "ipfs://QmAvatar/model.vrm", type: "model/vrm" },
          ],
        },
      })
    ).toBe("ipfs://QmAvatar/model.vrm");
    expect(findAvatarModelUri({ animation_url: "avatar.glb" })).toBe(
      "avatar.glb"
    );
  });

  it("normalizes valid Metaplex traits and ignores malformed ones", () => {
    expect(
      parseAvatarTraits({
        attributes: [
          { trait_type: "Faction", value: "Void" },
          { traitType: "Level", value: 7, displayType: "number" },
          { trait_type: "Ignored", value: true },
          null,
        ],
      })
    ).toEqual([
      { traitType: "Faction", value: "Void" },
      { traitType: "Level", value: 7, displayType: "number" },
    ]);
  });

  it("builds a primary IPFS URL plus the Space fallback gateways", () => {
    expect(
      avatarAssetUrlCandidates(
        "ipfs://QmAvatar/model.vrm",
        "https://primary.example/ipfs"
      )
    ).toEqual([
      "https://primary.example/ipfs/QmAvatar/model.vrm",
      "https://ekza.io/ipfs/QmAvatar/model.vrm",
      "https://dweb.link/ipfs/QmAvatar/model.vrm",
    ]);
    expect(avatarAssetUrlCandidates("ar://abc/model.glb")).toEqual([
      "https://arweave.net/abc/model.glb",
    ]);
  });
});

describe("owned NFT parsing", () => {
  it("keeps only unique amount=1, decimals=0 mint accounts", () => {
    const nftMint = key(2).toBase58();
    expect(
      extractOwnedNftMints([
        parsedTokenAccount(nftMint),
        parsedTokenAccount(nftMint),
        parsedTokenAccount(key(3).toBase58(), "100", 2),
        parsedTokenAccount(key(4).toBase58(), "0", 0),
        parsedTokenAccount("not-a-pubkey"),
      ])
    ).toEqual([nftMint]);
  });
});

describe("loadOwnedAvatars", () => {
  it("loads SPL-owned Metaplex NFTs into the shared avatar shape", async () => {
    const owner = key(9);
    const mint = key(2).toBase58();
    const ignoredFungible = key(3).toBase58();
    const getParsedTokenAccountsByOwner = vi.fn().mockResolvedValue({
      value: [
        parsedTokenAccount(mint),
        parsedTokenAccount(ignoredFungible, "1000000", 6),
      ],
    });
    const getMultipleAccountsInfo = vi.fn().mockResolvedValue([
      {
        data: metadataAccount(
          "On-chain Avatar",
          "AVA",
          "ipfs://QmMetadata/avatar.json"
        ),
      },
    ]);
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://primary.example/")) {
        return new Response("unavailable", { status: 503 });
      }
      return new Response(
        JSON.stringify({
          name: "JSON Avatar",
          animation_url: "https://cdn.example/fallback.glb",
          attributes: [
            { trait_type: "Faction", value: "Moss" },
            { trait_type: "Generation", value: 1, display_type: "number" },
          ],
          properties: {
            files: [
              { uri: "cover.png", type: "image/png" },
              { uri: "ipfs://QmModel/avatar.vrm", type: "model/vrm" },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });
    const fetchImpl = fetchMock as unknown as typeof fetch;
    const connection = {
      getParsedTokenAccountsByOwner,
      getMultipleAccountsInfo,
    } as unknown as Connection;

    await expect(
      loadOwnedAvatars(connection, owner, {
        fetchImpl,
        ipfsGateway: "https://primary.example/ipfs",
        metadataConcurrency: 2,
      })
    ).resolves.toEqual([
      {
        mint,
        owner: owner.toBase58(),
        seed: mint,
        name: "JSON Avatar",
        modelUrl: "https://primary.example/ipfs/QmModel/avatar.vrm",
        traits: [
          { traitType: "Faction", value: "Moss" },
          { traitType: "Generation", value: 1, displayType: "number" },
        ],
      },
    ]);

    expect(getParsedTokenAccountsByOwner).toHaveBeenCalledWith(owner, {
      programId: AVATAR_TOKEN_PROGRAM_ID,
    });
    expect(getMultipleAccountsInfo).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      "https://primary.example/ipfs/QmMetadata/avatar.json",
      "https://ekza.io/ipfs/QmMetadata/avatar.json",
    ]);
  });

  it("omits malformed metadata and NFTs without a 3D model", async () => {
    const owner = key(9);
    const firstMint = key(2).toBase58();
    const secondMint = key(3).toBase58();
    const connection = {
      getParsedTokenAccountsByOwner: vi.fn().mockResolvedValue({
        value: [parsedTokenAccount(firstMint), parsedTokenAccount(secondMint)],
      }),
      getMultipleAccountsInfo: vi.fn().mockResolvedValue([
        { data: new Uint8Array([4]) },
        {
          data: metadataAccount(
            "Portrait only",
            "PIC",
            "https://metadata.example/portrait.json"
          ),
        },
      ]),
    } as unknown as Connection;
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ name: "Portrait", image: "portrait.png" }), {
        status: 200,
      })
    ) as typeof fetch;

    await expect(
      loadOwnedAvatars(connection, owner.toBase58(), { fetchImpl })
    ).resolves.toEqual([]);
  });
});
