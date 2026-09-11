/** Framework-neutral clients for the purchase passport. No wallet provider,
 * account database, or Solana transaction dependency is pulled into this module. */
export type PassportProjectId = "ekza-space" | "ekza-mirror" | "omoba";
export type PassportRendition = {
  id: string; url: string; sha256: string; sizeBytes: number; format: string;
};
export type ProjectSupport = {
  projectId: PassportProjectId; platform: string; profile: string;
  status: "approved"; rendition: PassportRendition;
};
export type CatalogAvatar = { avatarId: string; name: string; thumbnailUrl: string; support: ProjectSupport[] };
export type PurchasedAvatar = CatalogAvatar & { mint: string; priceLamports?: string };
export type PassportSession = { accessToken: string; expiresAt: string; wallet: string };
export type PassportChallenge = { challengeId: string; message: string; expiresAt: string; projectId?: PassportProjectId };
export type PassportDevice = { deviceCode: string; userCode: string; verificationUrl: string; expiresAt: string; interval: number };
export type PassportDevicePoll = { status: "pending" } | ({ status: "approved" } & PassportSession);
export type PassportLibrary = { schema: "ekza.passport.library.v1"; network: "solana-devnet"; wallet: string; expiresAt: string; items: PurchasedAvatar[] };
export type PassportCatalog = { schema: "ekza.passport.catalog.v1"; network: "solana-devnet"; items: CatalogAvatar[] };
export type PassportTicketRequest = { projectId: PassportProjectId; avatarId: string; mint: string; sessionId: string };
export type PassportTicket = { ticket: string; expiresAt: string; avatar: PurchasedAvatar; support: ProjectSupport };
export type PassportConsumeRequest = { ticket: string; projectId: PassportProjectId; sessionId: string };
export type PassportConsumedTicket = { wallet: string; avatarId: string; mint: string; expiresAt: string; support: ProjectSupport };
export type PassportClientOptions = { fetchImpl?: typeof fetch; allowLocalhost?: boolean };

export class PassportApiError extends Error {
  constructor(public readonly status: number, message: string) { super(message); this.name = "PassportApiError"; }
}
function safeUrl(value: string, local: boolean): URL {
  const url = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.hash || (url.protocol !== "https:" && !(local && loopback && url.protocol === "http:"))) throw new Error("Passport requires HTTPS or explicitly enabled localhost.");
  return url;
}
async function boundedBytes(response: Response, limit: number): Promise<Uint8Array> {
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) throw new Error("Response exceeds the expected size.");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Response body is empty.");
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const { done, value } = await reader.read(); if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new Error("Response exceeds the expected size."); }
    chunks.push(value);
  }
  const result = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
}
const projects = new Set(["ekza-space", "ekza-mirror", "omoba"]);
function validateSupport(value: ProjectSupport): void {
  const rendition = value?.rendition;
  if (!projects.has(value?.projectId) || value?.status !== "approved" || !value.platform || !value.profile || !rendition || !/^[0-9a-f]{64}$/.test(rendition.sha256) || rendition.id !== `sha256:${rendition.sha256}` || !Number.isSafeInteger(rendition.sizeBytes) || rendition.sizeBytes <= 0 || rendition.sizeBytes > 104_857_600 || !rendition.url || !rendition.format) throw new Error("Passport returned an invalid approved rendition.");
}
function validateAvatar(value: CatalogAvatar): void {
  if (!/^solana:devnet:avatar-data:[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value?.avatarId) || typeof value.name !== "string" || !Array.isArray(value.support)) throw new Error("Passport returned an invalid avatar identity.");
  for (const support of value.support) validateSupport(support);
  if (new Set(value.support.map((support) => support.projectId)).size !== value.support.length) throw new Error("Passport returned ambiguous project support.");
}

export class PassportClient {
  private readonly baseUrl: string;
  private readonly fetcher: typeof fetch;
  constructor(baseUrl: string, options: PassportClientOptions = {}) {
    const url = safeUrl(baseUrl, options.allowLocalhost ?? false);
    if (url.search) throw new Error("Passport base URL must not contain a query.");
    this.baseUrl = url.toString().replace(/\/$/, "");
    this.fetcher = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }
  private async request<T>(path: string, body?: unknown, accessToken?: string): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    const response = await this.fetcher(`${this.baseUrl}/${path}`, { method: body === undefined ? "GET" : "POST", headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }), credentials: "omit", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(30_000) });
    const bytes = await boundedBytes(response, 4 * 1024 * 1024);
    let payload: any;
    try { payload = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new PassportApiError(response.status, "Passport returned invalid JSON."); }
    if (!response.ok) throw new PassportApiError(response.status, typeof payload?.error === "string" ? payload.error : "Passport request failed.");
    return payload as T;
  }
  challenge(wallet: string, userCode?: string) { return this.request<PassportChallenge>("challenge", { wallet, ...(userCode ? { userCode } : {}) }); }
  createSession(challengeId: string, signature: string) { return this.request<PassportSession>("session", { challengeId, signature }); }
  device(projectId: PassportProjectId) { return this.request<PassportDevice>("device", { projectId }); }
  pollDevice(deviceCode: string) { return this.request<PassportDevicePoll>("device/poll", { deviceCode }); }
  deviceDetails(userCode: string) { return this.request<{ projectId: PassportProjectId; userCode: string; expiresAt: string }>(`device?userCode=${encodeURIComponent(userCode)}`); }
  async library(accessToken: string): Promise<PassportLibrary> {
    const result = await this.request<PassportLibrary>("library", undefined, accessToken);
    if (result.schema !== "ekza.passport.library.v1" || result.network !== "solana-devnet" || !Array.isArray(result.items)) throw new Error("Unsupported passport library.");
    for (const avatar of result.items) {
      validateAvatar(avatar);
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(avatar.mint)) throw new Error("Invalid purchased mint.");
      if (avatar.priceLamports !== undefined && !/^\d+$/.test(avatar.priceLamports)) throw new Error("Invalid avatar acquisition price.");
    }
    return result;
  }
  async catalog(): Promise<PassportCatalog> {
    const result = await this.request<PassportCatalog>("catalog");
    if (result.schema !== "ekza.passport.catalog.v1" || result.network !== "solana-devnet" || !Array.isArray(result.items)) throw new Error("Unsupported passport catalog.");
    for (const avatar of result.items) validateAvatar(avatar);
    return result;
  }
  receipt(accessToken: string, signature: string) { return this.request<{ verified: true; receipts: { mint: string; template: string; signature: string; priceLamports: string }[] }>("receipt", { signature }, accessToken); }
  async ticket(accessToken: string, request: PassportTicketRequest): Promise<PassportTicket> {
    const result = await this.request<PassportTicket>("ticket", request, accessToken);
    validateAvatar(result.avatar); validateSupport(result.support);
    if (result.avatar.avatarId !== request.avatarId || result.avatar.mint !== request.mint || result.support.projectId !== request.projectId) throw new Error("Passport returned a ticket for a different selection.");
    return result;
  }
  async consumeTicket(request: PassportConsumeRequest): Promise<PassportConsumedTicket> {
    const result = await this.request<PassportConsumedTicket>("ticket/consume", request);
    validateSupport(result.support);
    if (result.support.projectId !== request.projectId) throw new Error("Passport returned the wrong project scope.");
    return result;
  }
}

/** Download only the exact approved artifact. Callers choose a renderer that
 * supports rendition.format/profile; validation here proves bytes, not rig fit. */
export async function downloadVerifiedRendition(
  rendition: PassportRendition,
  options: PassportClientOptions & { signal?: AbortSignal } = {},
): Promise<Uint8Array> {
  if (!/^[0-9a-f]{64}$/.test(rendition.sha256) || rendition.id !== `sha256:${rendition.sha256}` || !Number.isSafeInteger(rendition.sizeBytes) || rendition.sizeBytes < 1 || rendition.sizeBytes > 104_857_600) throw new Error("Invalid rendition integrity descriptor.");
  const url = safeUrl(rendition.url, options.allowLocalhost ?? false);
  const response = await (options.fetchImpl ?? globalThis.fetch.bind(globalThis))(url.toString(), { credentials: "omit", redirect: "error", signal: options.signal ?? AbortSignal.timeout(60_000) });
  if (!response.ok) throw new PassportApiError(response.status, "Approved avatar download failed.");
  const bytes = await boundedBytes(response, rendition.sizeBytes);
  if (bytes.byteLength !== rendition.sizeBytes) throw new Error("Avatar size does not match its approved rendition.");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  const actual = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (actual !== rendition.sha256) throw new Error("Avatar hash does not match its approved rendition.");
  return bytes;
}
