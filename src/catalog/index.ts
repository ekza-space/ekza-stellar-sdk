/** Registry v2 and account contracts. This module has no wallet or renderer dependency. */
import { downloadVerifiedRendition } from "../passport";
export const SPACE_PROJECT = "ekza-space";
export const SPACE_PROFILE = "vrm-humanoid-v1";
export const VERIFIED_AVATAR_PREFIX = "ekza-v2:";
export type Rendition = {
  platform: string;
  profile: string;
  format: string;
  sha256: string;
  sizeBytes: number;
  downloadUrl: string;
};
export type RegistryAvatar = {
  id: string;
  name: string;
  access: "free" | "owned";
  thumbnailUrl?: string | null;
  origin: { kind: string; revisionId?: string };
  license: { text: string; attribution: string };
  renditions: Rendition[];
  projectSupport: {
    projectId: string;
    platform: string;
    profile: string;
    status: string;
  }[];
};
export type SpaceAvatar = {
  id: string;
  revisionId: string;
  name: string;
  thumbnailUrl?: string | null;
  license: { text: string; attribution: string };
  rendition: Rendition;
};
export type AccountSession = {
  projectId: "ekza-space";
  expiresAt: string;
  account: { id: string; username: string };
};
export type AccountDevice = {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresAt: string;
  interval: number;
};
export type AccountPoll =
  | { status: "pending" }
  | {
      status: "approved";
      scope: "library" | "space-session";
      projectId: string;
      accessToken: string;
      expiresAt: string;
    };
export class RegistryError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function validateRendition(r: Rendition): void {
  if (
    !r ||
    typeof r.downloadUrl !== "string" ||
    typeof r.sha256 !== "string" ||
    typeof r.format !== "string" ||
    r.platform !== "universal" ||
    r.profile !== SPACE_PROFILE ||
    !["vrm0", "vrm1"].includes(r.format) ||
    !/^[0-9a-f]{64}$/.test(r.sha256) ||
    !Number.isSafeInteger(r.sizeBytes) ||
    r.sizeBytes < 20 ||
    r.sizeBytes > 50 * 1024 * 1024
  )
    throw new Error("Invalid Space rendition.");
  const url = new URL(r.downloadUrl);
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
  )
    throw new Error("Invalid rendition URL.");
}
export function spaceAvatars(items: RegistryAvatar[]): SpaceAvatar[] {
  return approvedAvatars(items, SPACE_PROJECT);
}

// Projects opting into the same universal VRM profile still approve releases separately.
function approvedAvatars(items: RegistryAvatar[], project: string): SpaceAvatar[] {
  const results: SpaceAvatar[] = [];
  for (const item of items) {
    if (
      !item ||
      !Array.isArray(item.renditions) ||
      !Array.isArray(item.projectSupport)
    )
      throw new Error("Invalid catalogue entry.");
    if (
      item.access !== "free" ||
      item.origin?.kind !== "studio" ||
      !item.projectSupport.some(
        (s) =>
          s.projectId === project &&
          s.platform === "universal" &&
          s.profile === SPACE_PROFILE &&
          s.status === "approved",
      )
    )
      continue;
    if (
      !item.id?.startsWith("ekza:avatar:") ||
      !uuid.test(item.id.slice(12)) ||
      !uuid.test(item.origin.revisionId ?? "") ||
      typeof item.name !== "string" ||
      typeof item.license?.text !== "string" ||
      typeof item.license.attribution !== "string"
    )
      throw new Error("Invalid Studio avatar.");
    const renditions = item.renditions.filter(
      (r) => r.platform === "universal" && r.profile === SPACE_PROFILE,
    );
    if (renditions.length !== 1) throw new Error("Ambiguous Space rendition.");
    const rendition = renditions[0];
    validateRendition(rendition);
    results.push({
      id: item.id,
      revisionId: item.origin.revisionId!,
      name: item.name,
      thumbnailUrl: item.thumbnailUrl,
      license: item.license,
      rendition,
    });
  }
  if (new Set(results.map((a) => a.id)).size !== results.length)
    throw new Error("Ambiguous Space releases.");
  return results;
}
export function parseCatalogue(value: unknown): RegistryAvatar[] {
  const v = value as {
    schema?: string;
    count?: number;
    items?: RegistryAvatar[];
  };
  if (
    v?.schema !== "ekza.avatar.catalog.v2" ||
    !Array.isArray(v.items) ||
    v.count !== v.items.length
  )
    throw new Error("Incomplete catalogue.");
  return v.items;
}
export function avatarReference(rendition: Rendition): string {
  validateRendition(rendition);
  return VERIFIED_AVATAR_PREFIX + JSON.stringify(rendition);
}
export function parseAvatarReference(value: string): Rendition | null {
  if (!value.startsWith(VERIFIED_AVATAR_PREFIX)) return null;
  if (value.length > 4096) throw new Error("Avatar reference is too large.");
  const r = JSON.parse(value.slice(VERIFIED_AVATAR_PREFIX.length)) as Rendition;
  validateRendition(r);
  return r;
}
export async function downloadSpaceAvatar(
  r: Rendition,
  signal?: AbortSignal,
  fetchImpl?: typeof fetch,
): Promise<Blob> {
  validateRendition(r);
  const bytes = await downloadVerifiedRendition(
    { ...r, id: `sha256:${r.sha256}`, url: r.downloadUrl },
    { signal, fetchImpl, allowLocalhost: true },
  );
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== bytes.length
  )
    throw new Error("Invalid VRM container.");
  return new Blob([bytes as Uint8Array<ArrayBuffer>], {
    type: "model/gltf-binary",
  });
}
export class RegistryClient {
  constructor(
    private readonly base: string,
    private readonly fetcher: typeof fetch = globalThis.fetch.bind(globalThis),
  ) {
    const url = new URL(base);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !(
        url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      )
    )
      throw new Error("Invalid Registry URL.");
    this.base = base.replace(/\/$/, "");
  }
  private async request(
    path: string,
    body?: unknown,
    token?: string,
  ): Promise<any> {
    const response = await this.fetcher(this.base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (
      !response.ok ||
      response.headers.get("x-studio-status") === "unavailable"
    )
      throw new RegistryError(
        response.ok ? 503 : response.status,
        "Registry request failed.",
      );
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Empty Registry response.");
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 4 * 1024 * 1024) {
          await reader.cancel();
          throw new Error("Registry response too large.");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  async catalogue(project: string = SPACE_PROJECT): Promise<SpaceAvatar[]> {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(project)) throw new Error("Invalid Registry project.");
    return approvedAvatars(
      parseCatalogue(
        await this.request(
          `/v2/avatars?project=${project}&platform=universal&profile=${SPACE_PROFILE}`,
        ),
      ),
      project,
    );
  }
  device(
    scope: "library" | "space-session" = "library",
  ): Promise<AccountDevice> {
    return this.request("/v1/account/device", {
      projectId: SPACE_PROJECT,
      scope,
    });
  }
  poll(deviceCode: string): Promise<AccountPoll> {
    return this.request("/v1/account/device/poll", { deviceCode });
  }
  async session(token: string): Promise<AccountSession> {
    const v = await this.request("/v1/account/session", {}, token);
    if (
      v.projectId !== SPACE_PROJECT ||
      !uuid.test(v.account?.id) ||
      typeof v.account?.username !== "string" ||
      !(Date.parse(v.expiresAt) > Date.now())
    )
      throw new Error("Invalid Space session.");
    return v;
  }
  async library(token: string): Promise<SpaceAvatar[]> {
    const v = await this.request("/v1/account/library", undefined, token);
    if (
      v.schema !== "ekza.account.library.v1" ||
      v.projectId !== SPACE_PROJECT ||
      !Array.isArray(v.items)
    )
      throw new Error("Invalid Space library.");
    return spaceAvatars(v.items);
  }
}
