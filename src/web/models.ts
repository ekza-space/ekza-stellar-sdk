import { downloadSpaceAvatar, type Rendition } from "../catalog";

export type WebAvatarOptions = {
  /** Active model transfers per library, including requests draining after cancellation. */
  concurrency?: number;
  /** Time from transfer start, excluding time spent in the queue. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export type AvatarModel = {
  readonly objectUrl: string;
  /** Release after the renderer stops using the URL. Safe to call more than once. */
  release(): void;
};

type Waiter = {
  resolve(model: AvatarModel): void;
  reject(error: unknown): void;
};

type Entry = {
  key: string;
  rendition: Rendition;
  waiters: Set<Waiter>;
  users: number;
  controller?: AbortController;
  url?: string;
};

function cancelled() {
  return new DOMException("Avatar request cancelled.", "AbortError");
}

// Only active loads and leases are retained. A lease owns one reference,
// never the transfer itself. One viewer leaving cannot cancel another viewer.
export class ModelPool {
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Set<Entry>();
  private active = 0;
  private readonly limit: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl?: typeof fetch;

  constructor(options: WebAvatarOptions) {
    this.limit = options.concurrency ?? 3;
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.fetchImpl = options.fetchImpl;
    if (!Number.isSafeInteger(this.limit) || this.limit < 1 || this.limit > 16 ||
        !Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > 2_147_483_647)
      throw new RangeError("Invalid avatar transfer limits.");
  }

  acquire(key: string, rendition: Rendition, signal?: AbortSignal): Promise<AvatarModel> {
    if (signal?.aborted) return Promise.reject(cancelled());
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { key, rendition, waiters: new Set(), users: 0 };
      this.entries.set(key, entry);
      this.pending.add(entry);
    }
    if (entry.url) return Promise.resolve(this.lease(entry));
    const resource = entry;
    return new Promise((resolve, reject) => {
      const done = () => signal?.removeEventListener("abort", abort);
      const waiter: Waiter = {
        resolve: (model) => { done(); resolve(model); },
        reject: (error) => { done(); reject(error); },
      };
      const abort = () => {
        resource.waiters.delete(waiter);
        waiter.reject(cancelled());
        if (!resource.waiters.size && !resource.users) this.drop(resource);
      };
      resource.waiters.add(waiter);
      signal?.addEventListener("abort", abort, { once: true });
      this.pump();
    });
  }

  private lease(entry: Entry): AvatarModel {
    entry.users++;
    let released = false;
    return {
      objectUrl: entry.url!,
      release: () => {
        if (released) return;
        released = true;
        if (--entry.users === 0) this.drop(entry);
      },
    };
  }

  retain(approved: ReadonlySet<string>) {
    for (const entry of this.entries.values()) {
      if (!approved.has(entry.key)) this.drop(entry);
    }
  }

  private drop(entry: Entry, reason: unknown = cancelled()) {
    if (this.entries.get(entry.key) !== entry) return;
    this.entries.delete(entry.key);
    this.pending.delete(entry);
    entry.controller?.abort();
    if (entry.url) URL.revokeObjectURL(entry.url);
    for (const waiter of entry.waiters) waiter.reject(reason);
    entry.waiters.clear();
  }

  private pump() {
    while (this.active < this.limit && this.pending.size) {
      const next = this.pending.values().next().value!;
      this.pending.delete(next);
      this.active++;
      void this.transfer(next);
    }
  }

  private async transfer(entry: Entry) {
    const controller = new AbortController();
    entry.controller = controller;
    const timer = setTimeout(() => {
      this.drop(entry, new Error("Avatar download timed out."));
    }, this.timeoutMs);
    try {
      const blob = await downloadSpaceAvatar(entry.rendition, controller.signal, this.fetchImpl);
      if (controller.signal.aborted) return;
      entry.url = URL.createObjectURL(blob);
      for (const waiter of entry.waiters) waiter.resolve(this.lease(entry));
      entry.waiters.clear();
    } catch (error) {
      this.drop(entry, error);
    } finally {
      clearTimeout(timer);
      entry.controller = undefined;
      this.active--;
      this.pump();
    }
  }
}
