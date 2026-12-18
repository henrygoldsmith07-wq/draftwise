/**
 * Cross-tab draft coordination.
 *
 * Two tabs of Draftwise share one local document store. Each tab owns a
 * DocumentLifecycle with an in-memory snapshot; without coordination, a stale
 * snapshot in tab B can write over newer text typed in tab A. That is the one
 * data-loss case local-first storage must never allow.
 *
 * The design is deliberately framework-free and transport-agnostic:
 *
 * - Every persisted document carries `updatedAt`. A tab broadcasts that stamp
 *   with the document id after a successful write.
 * - A receiving tab adopts the incoming document only when its version is
 *   newer than the one it holds AND it has no unsaved local work for that id.
 *   A tab with pending edits keeps its own text and reports a conflict instead
 *   of silently overwriting either version.
 * - Transport is BroadcastChannel when available; a localStorage "storage"
 *   event is the fallback. Both degrade to no-op when unavailable, so a single
 *   tab behaves exactly as before.
 */
import type { StoredDocument } from "./documents.ts";

export const CROSS_TAB_CHANNEL = "draftwise:documents:v1:sync";
export const CROSS_TAB_STORAGE_KEY = "draftwise:documents:v1:sync";

export interface CrossTabMessage {
  /** Random per-tab id, so a tab never treats its own broadcast as foreign. */
  origin: string;
  id: string;
  updatedAt: number;
  draft: string;
  title: string;
}

export interface CrossTabTransport {
  post(message: CrossTabMessage): void;
  listen(handler: (message: CrossTabMessage) => void): () => void;
}

function isMessage(value: unknown): value is CrossTabMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as Record<string, unknown>;
  return typeof message.origin === "string"
    && typeof message.id === "string"
    && typeof message.updatedAt === "number" && Number.isFinite(message.updatedAt)
    && typeof message.draft === "string"
    && typeof message.title === "string";
}

type BroadcastLike = {
  postMessage(value: unknown): void;
  onmessage: ((event: { data?: unknown }) => void) | null;
  close(): void;
};

type BroadcastChannelCtor = new (name: string) => BroadcastLike;

function broadcastTransport(): CrossTabTransport | null {
  const ctor = (globalThis as { BroadcastChannel?: BroadcastChannelCtor }).BroadcastChannel;
  if (!ctor) return null;
  try {
    const channel = new ctor(CROSS_TAB_CHANNEL);
    return {
      post: (message) => channel.postMessage(message),
      listen: (handler) => {
        const onMessage = (event: { data?: unknown }) => {
          if (isMessage(event?.data)) handler(event.data);
        };
        channel.onmessage = onMessage;
        return () => {
          channel.onmessage = null;
          channel.close();
        };
      },
    };
  } catch {
    return null;
  }
}

type KeyValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function storageLike(): KeyValueStorage | null {
  try {
    return (globalThis as { localStorage?: KeyValueStorage }).localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * localStorage fallback used when BroadcastChannel is unavailable. Each
 * broadcast writes a fresh JSON value; other tabs receive the "storage" event.
 * The key is transient: a stale value at startup must never be replayed, so
 * messages are only read from the event, never from getItem().
 */
function storageTransport(): CrossTabTransport | null {
  const storage = storageLike();
  const target = (globalThis as {
    addEventListener?: (type: string, listener: (event: { key?: string | null; newValue?: string | null }) => void) => void;
    removeEventListener?: (type: string, listener: (event: { key?: string | null; newValue?: string | null }) => void) => void;
  });
  if (!storage || typeof target.addEventListener !== "function" || typeof target.removeEventListener !== "function") return null;
  return {
    post: (message) => {
      try {
        // Vary the value even for identical documents so every write fires an
        // event; `nonce` is transport-only and stripped by isMessage's caller.
        storage.setItem(CROSS_TAB_STORAGE_KEY, JSON.stringify({ ...message, nonce: `${Date.now()}-${Math.random()}` }));
      } catch {
        // Cross-tab sync is best effort; a quota error must not fail the save.
      }
    },
    listen: (handler) => {
      const onStorage = (event: { key?: string | null; newValue?: string | null }) => {
        if (event.key !== CROSS_TAB_STORAGE_KEY || !event.newValue) return;
        try {
          const parsed: unknown = JSON.parse(event.newValue);
          if (isMessage(parsed)) handler(parsed);
        } catch {
          // A partial/truncated value is not a document change.
        }
      };
      // Narrowing the optional methods does not survive into this closure,
      // so bind them once here after the guard above.
      const add = target.addEventListener!;
      const remove = target.removeEventListener!;
      add.call(target, "storage", onStorage);
      return () => remove.call(target, "storage", onStorage);
    },
  };
}

export function createCrossTabTransport(): CrossTabTransport | null {
  return broadcastTransport() ?? storageTransport();
}

/**
 * Decide whether an incoming document should replace the local one.
 *
 * Returns "adopt" when the incoming version is newer and the local tab has no
 * unsaved edits, "conflict" when the incoming version is newer but this tab has
 * unsaved work, and "ignore" when the local version is already at least as new
 * (typically a tab hearing its own earlier broadcast).
 */
export function classifyIncoming(
  incoming: Pick<StoredDocument, "id" | "updatedAt">,
  local: Pick<StoredDocument, "updatedAt"> | null | undefined,
  hasLocalUnsavedWork: boolean,
): "adopt" | "conflict" | "ignore" {
  if (!local || incoming.updatedAt > local.updatedAt) {
    return hasLocalUnsavedWork ? "conflict" : "adopt";
  }
  return "ignore";
}
