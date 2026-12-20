import {
  parseAvatarReference,
  validateRendition,
  type Rendition,
  type SpaceAvatar,
} from "../catalog";
import { ModelPool, type AvatarModel, type WebAvatarOptions } from "./models";

export { RegistryClient, RegistryError, VERIFIED_AVATAR_PREFIX } from "../catalog";
export type { SpaceAvatar as WebAvatar, Rendition } from "../catalog";
export type { AvatarModel, WebAvatarOptions } from "./models";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

// A network reference identifies bytes. It cannot grant a new approval,
// provide a new download location or bypass the local catalogue.
function modelKey(r: Rendition): string {
  return JSON.stringify([r.platform, r.profile, r.format, r.sha256, r.sizeBytes, r.downloadUrl]);
}

export function sameRelease(a: SpaceAvatar, b: SpaceAvatar): boolean {
  return a.id === b.id && a.revisionId === b.revisionId &&
    modelKey(a.rendition) === modelKey(b.rendition);
}

function snapshot(item: SpaceAvatar): SpaceAvatar {
  if (typeof item?.id !== "string" || !item.id.startsWith("ekza:avatar:") ||
      !uuid.test(item.id.slice(12)) || typeof item.revisionId !== "string" ||
      !uuid.test(item.revisionId) || typeof item.name !== "string" ||
      typeof item.license?.text !== "string" || typeof item.license.attribution !== "string")
    throw new Error("Invalid approved avatar.");
  validateRendition(item.rendition);
  return Object.freeze({
    ...item,
    license: Object.freeze({ ...item.license }),
    rendition: Object.freeze({ ...item.rendition }),
  });
}

/** One library per trusted Registry origin and project. No singleton, storage,
 * renderer, account token or socket. The application owns those lifetimes. */
export class WebAvatarLibrary {
  private approved = new Map<string, SpaceAvatar>();
  private byModel = new Map<string, SpaceAvatar>();
  private readonly pool: ModelPool;

  constructor(options: WebAvatarOptions = {}) {
    this.pool = new ModelPool(options);
  }

  /** Install a complete approved list from RegistryClient.catalogue() or a
   * trusted game server. A failed refresh must never be passed as an empty list. */
  replaceCatalogue(items: readonly SpaceAvatar[]): SpaceAvatar[] {
    if (!Array.isArray(items)) throw new Error("Invalid approved catalogue.");
    const next = new Map<string, SpaceAvatar>();
    const byModel = new Map<string, SpaceAvatar>();
    for (const item of items) {
      const avatar = snapshot(item);
      if (next.has(avatar.id)) throw new Error("Ambiguous avatar release.");
      next.set(avatar.id, avatar);
      byModel.set(modelKey(avatar.rendition), avatar);
    }
    this.approved = next;
    this.byModel = byModel;
    this.pool.retain(new Set(byModel.keys()));
    return [...next.values()];
  }

  find(id: string): SpaceAvatar | undefined {
    return this.approved.get(id);
  }

  resolveReference(reference: string): SpaceAvatar | undefined {
    try {
      const rendition = parseAvatarReference(reference);
      return rendition ? this.byModel.get(modelKey(rendition)) : undefined;
    } catch {
      return undefined;
    }
  }

  /** AbortSignal cancels a pending acquisition. A resolved model must be released. */
  async acquire(avatar: SpaceAvatar, signal?: AbortSignal): Promise<AvatarModel> {
    const approved = this.approved.get(avatar.id);
    if (!approved || !sameRelease(approved, avatar))
      throw new Error("This avatar version is not in the approved catalogue.");
    const model = await this.pool.acquire(modelKey(approved.rendition), approved.rendition, signal);
    const latest = this.approved.get(approved.id);
    if (signal?.aborted || !latest || !sameRelease(latest, approved)) {
      model.release();
      throw new DOMException("Avatar selection expired.", "AbortError");
    }
    return model;
  }

  clear(): void {
    this.replaceCatalogue([]);
  }
}
