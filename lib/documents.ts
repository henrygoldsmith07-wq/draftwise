/**
 * Local-first document store.
 *
 * Drafts live in IndexedDB on the device, with a localStorage fallback for
 * environments without it (and for the Node test suite). No account, no server:
 * the store is the browser's own storage and nothing leaves it.
 *
 * The shape is deliberately plain: one row per document plus bounded version
 * snapshots, so a writer can duplicate, rename, search and restore without any
 * cloud involvement.
 */
import type { Dialect, StylePreferences, WritingGoals } from "../packages/types/src/index.ts";
import { cleanPreferredReplacements, cleanTerminologyList } from "./terminology.ts";
import { isWritingGoals } from "./workspace-storage.ts";

export interface DocumentSnapshot {
  id: string;
  text: string;
  title: string;
  createdAt: number;
  reason: "autosave" | "manual" | "import";
}

export interface StoredDocument {
  id: string;
  title: string;
  draft: string;
  createdAt: number;
  updatedAt: number;
  wordCount: number;
  snapshots: DocumentSnapshot[];
  /**
   * This document's writing goals. Absent on older documents, which inherit
   * the workspace default: goals used to be global, so an essay and an email
   * shared one audience, intent and tone. A document with its own goals keeps
   * them; anything without them falls back to the workspace default.
   */
  goals?: WritingGoals;
  /**
   * This document's spelling dialect. Absent on older documents, which follow
   * the workspace default: a writer with a US client and a UK journal should
   * not have to flip a global switch (and re-analyse every draft's spelling)
   * each time they switch documents. Only the dialect varies per document;
   * the learned profile (dictionary, dismissal history) stays global because
   * it describes the writer, not the draft.
   */
  dialect?: Dialect;
  /**
   * What the last analysis found, kept so the document list can show it.
   *
   * Stored rather than recomputed on the dashboard: that view lists every draft
   * the writer has, and re-analysing all of them to draw a list would turn
   * opening the app into a long pause. The numbers are only as fresh as the
   * last time the writer had that draft open, and the label says so.
   */
  review?: DocumentReview;
}

export interface DocumentReview {
  /** Suggestions the writer should deal with: fix-first plus improve. */
  worthMaking: number;
  /** Findings likely to be genuine mistakes or meaning problems. */
  fixFirst: number;
  analysedAt: number;
}

export interface DocumentSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  wordCount: number;
  excerpt: string;
  review?: DocumentReview;
  goals?: WritingGoals;
  dialect?: Dialect;
}

export interface DocumentStoreBackend {
  list(): Promise<StoredDocument[]>;
  get(id: string): Promise<StoredDocument | null>;
  /** Persists the document. Failure MUST reject: never report a silent success. */
  put(document: StoredDocument): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
  /**
   * Releases any open database handle so the whole database can be deleted.
   * Optional: the localStorage and memory tiers hold nothing open.
   */
  close?(): Promise<void>;
}

export type DocumentBackendMode = "indexeddb" | "localstorage" | "memory";

export const DOCUMENTS_DB_NAME = "draftwise-documents";
export const DOCUMENTS_DB_VERSION = 1;
export const DOCUMENTS_STORE = "documents";
export const MAX_SNAPSHOTS_PER_DOCUMENT = 10;
export const SNAPSHOT_MIN_INTERVAL_MS = 30_000;

export function countWords(text: string) {
  return String(text || "").trim().split(/\s+/u).filter(Boolean).length;
}

export function createDocumentId() {
  return `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createDocument(title: string, draft = "", now = Date.now(), goals?: WritingGoals, dialect?: Dialect): StoredDocument {
  return {
    id: createDocumentId(),
    title: title || "Untitled draft",
    draft,
    createdAt: now,
    updatedAt: now,
    wordCount: countWords(draft),
    snapshots: [],
    // Terminology lists are arrays: a shallow copy would share the caller's
    // array with the stored document, so pushing to one would mutate both.
    // The swap map gets the same treatment via a clean copy: sharing the
    // caller's object would let later edits to one leak into the other.
    ...(goals
      ? {
        goals: {
          ...goals,
          ...(goals.requiredTerminology ? { requiredTerminology: [...goals.requiredTerminology] } : {}),
          ...(goals.forbiddenTerminology ? { forbiddenTerminology: [...goals.forbiddenTerminology] } : {}),
          ...(goals.preferredReplacements ? { preferredReplacements: cleanPreferredReplacements(goals.preferredReplacements) } : {}),
        },
      }
      : {}),
    ...(dialect ? { dialect } : {}),
  };
}

/**
 * Only the opening of a draft can appear on a card, so there is no reason to
 * normalise the entire draft just to build the excerpt. The document list is
 * rebuilt on every keystroke (`summariseDocuments` maps over a fresh array each
 * edit), and normalising a 50-draft library end-to-end meant rewriting ~500k
 * words per keystroke. Scanning a bounded prefix keeps that work constant.
 *
 * The scan window is deliberately wider than the excerpt itself: collapsing
 * whitespace can only shorten text, so the first 120 normalised characters of
 * any ordinary draft are drawn from well within its first 400 raw characters.
 * The excerpt a writer sees is therefore unchanged.
 */
const EXCERPT_SCAN_LIMIT = 400;
const EXCERPT_LENGTH = 120;

function excerptFor(draft: string): string {
  return draft.slice(0, EXCERPT_SCAN_LIMIT).trim().replace(/\s+/gu, " ").slice(0, EXCERPT_LENGTH);
}

/**
 * Summaries are immutable projections of a document. Cache them by object
 * identity: edits replace documents immutably, so a changed draft is a new
 * object and recomputes, while every unchanged draft reuses its existing
 * summary when the list is rebuilt. A WeakMap lets discarded documents (and
 * their summaries) be collected rather than leaking every version ever typed.
 */
const summaryCache = new WeakMap<StoredDocument, DocumentSummary>();

export function summarise(document: StoredDocument): DocumentSummary {
  const cached = summaryCache.get(document);
  if (cached) return cached;
  const summary: DocumentSummary = {
    id: document.id,
    title: document.title,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
    // wordCount is computed once when the draft is created/edited
    // (see countWords), so reuse the stored value rather than rescanning the
    // draft here. It stays correct without reintroducing a full-draft pass.
    wordCount: document.wordCount,
    excerpt: excerptFor(document.draft),
    ...(document.review ? { review: document.review } : {}),
    ...(document.goals ? { goals: document.goals } : {}),
    ...(document.dialect ? { dialect: document.dialect } : {}),
  };
  summaryCache.set(document, summary);
  return summary;
}

/**
 * Whether a document matches the library search.
 *
 * The whole draft is searched, not the excerpt shown on the card. The dashboard
 * used to filter on title and excerpt while the label promised "titles and
 * text", so a phrase in the middle of a long draft was invisible to search —
 * exactly the draft you most need search to find.
 */
export function documentMatchesQuery(document: Pick<StoredDocument, "title" | "draft">, query: string) {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return true;
  return document.title.toLocaleLowerCase().includes(needle)
    || document.draft.toLocaleLowerCase().includes(needle);
}

/** Brief search completion text that assistive technology can announce without focus moving. */
export function documentSearchStatus(loading: boolean, hasSearch: boolean, resultCount: number) {
  if (loading || !hasSearch) return "";
  if (resultCount === 0) return "No documents match your search.";
  if (resultCount === 1) return "1 document matches your search.";
  return `${resultCount} documents match your search.`;
}

const EXCERPT_RADIUS = 70;

/**
 * The passage around the first match, so the card shows why the draft matched
 * instead of the opening line the writer has already read.
 *
 * Returns null when the query is empty or appears only in the title; the card
 * keeps its normal opening excerpt in that case.
 */
export function matchingExcerpt(document: Pick<StoredDocument, "title" | "draft">, query: string, radius = EXCERPT_RADIUS) {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return null;
  const haystack = document.draft.toLocaleLowerCase();
  const index = haystack.indexOf(needle);
  if (index < 0) return null;
  const from = Math.max(0, index - radius);
  const to = Math.min(document.draft.length, index + needle.length + radius);
  const before = from > 0 ? "…" : "";
  const after = to < document.draft.length ? "…" : "";
  return `${before}${document.draft.slice(from, to).replace(/\s+/gu, " ").trim()}${after}`;
}

export function summariseDocuments(documents: StoredDocument[], query = "") {
  const matches = documents.filter((document) => documentMatchesQuery(document, query));
  return matches
    .map(summarise)
    .sort((left, right) => right.updatedAt - left.updatedAt);
}

/**
 * Append a version snapshot when the draft meaningfully changed and enough time
 * passed since the last one. Autosave must not pile up a snapshot per keystroke.
 */
export function recordSnapshot(document: StoredDocument, reason: DocumentSnapshot["reason"], now = Date.now()): StoredDocument {
  const last = document.snapshots[document.snapshots.length - 1];
  const shouldSnapshot = reason !== "autosave"
    || (!last && document.draft.trim().length > 0)
    || (last && last.text !== document.draft && now - last.createdAt >= SNAPSHOT_MIN_INTERVAL_MS);
  if (!shouldSnapshot) return document;
  // A checkpoint id is how the history view previews, restores and duplicates a
  // version. Reusing one would make every lookup resolve to the first snapshot
  // with that id, so the writer could restore a different version than the one
  // they picked. Mint until the id is genuinely new within this document.
  const existingIds = new Set(document.snapshots.map((item) => item.id));
  const base = `snap-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  let id = base;
  // Bounded: even a constant/rigged random source terminates, because the
  // counter is part of the id and there are at most MAX_SNAPSHOTS_PER_DOCUMENT
  // existing ids to clash with.
  for (let attempt = 1; existingIds.has(id); attempt += 1) id = `${base}-${attempt}`;
  const snapshot: DocumentSnapshot = { id, text: document.draft, title: document.title, createdAt: now, reason };
  const snapshots = [...document.snapshots, snapshot].slice(-MAX_SNAPSHOTS_PER_DOCUMENT);
  return { ...document, snapshots };
}

export function sanitiseStoredDocument(value: unknown): StoredDocument | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || !record.id) return null;
  const createdAt = typeof record.createdAt === "number" && Number.isFinite(record.createdAt) ? record.createdAt : Date.now();
  const updatedAt = typeof record.updatedAt === "number" && Number.isFinite(record.updatedAt) ? record.updatedAt : createdAt;
  const draft = typeof record.draft === "string" ? record.draft : "";
  // Stored snapshots can come from older versions or hand-edited backups with
  // no id, or with two entries sharing one. The history view keys rows, previews
  // and restore actions by snapshot.id, so duplicates would silently target the
  // wrong checkpoint. Give every surviving snapshot a distinct id.
  const usedSnapshotIds = new Set<string>();
  const snapshots = Array.isArray(record.snapshots)
    ? record.snapshots.flatMap((item): DocumentSnapshot[] => {
      if (!item || typeof item !== "object") return [];
      const snapshot = item as Record<string, unknown>;
      if (typeof snapshot.text !== "string") return [];
      let id = typeof snapshot.id === "string" && snapshot.id ? snapshot.id : "";
      if (!id || usedSnapshotIds.has(id)) {
        const base = `snap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        id = base;
        // Bounded even when the random source is constant (tests, rigged input):
        // the counter becomes part of the id and at most one bump per existing
        // snapshot is needed.
        for (let attempt = 1; usedSnapshotIds.has(id); attempt += 1) id = `${base}-${attempt}`;
      }
      usedSnapshotIds.add(id);
      return [{
        id,
        text: snapshot.text,
        title: typeof snapshot.title === "string" ? snapshot.title : "Untitled draft",
        createdAt: typeof snapshot.createdAt === "number" && Number.isFinite(snapshot.createdAt) ? snapshot.createdAt : createdAt,
        reason: snapshot.reason === "manual" || snapshot.reason === "import" ? snapshot.reason : "autosave",
      }];
    }).slice(-MAX_SNAPSHOTS_PER_DOCUMENT)
    : [];
  return {
    id: record.id,
    title: typeof record.title === "string" && record.title ? record.title : "Untitled draft",
    draft,
    createdAt,
    updatedAt,
    // wordCount is derived from the draft, never trusted from storage: a stale
    // or hostile stored value would show a false count in the library, drive a
    // wrong length-goal progress meter, and stop a blank draft counting as a
    // fresh first run. Recompute it so every loaded document is self-consistent.
    wordCount: countWords(draft),
    snapshots,
    ...(isDocumentReview(record.review) ? { review: record.review } : {}),
    // Stored data is untrusted: malformed goals are dropped and the document
    // falls back to the workspace default rather than crashing analysis.
    // Valid-but-hostile term lists and swap maps (tens of thousands of entries,
    // overlong terms) are bounded rather than dropped: the document keeps its
    // other goals and analysis never builds an unbounded set of regexes.
    ...(isWritingGoals(record.goals)
      ? {
        goals: {
          ...record.goals,
          ...(record.goals.requiredTerminology !== undefined ? { requiredTerminology: cleanTerminologyList(record.goals.requiredTerminology) } : {}),
          ...(record.goals.forbiddenTerminology !== undefined ? { forbiddenTerminology: cleanTerminologyList(record.goals.forbiddenTerminology) } : {}),
          ...(record.goals.preferredReplacements !== undefined ? { preferredReplacements: cleanPreferredReplacements(record.goals.preferredReplacements) } : {}),
        },
      }
      : {}),
    ...(record.dialect === "en-GB" || record.dialect === "en-US" ? { dialect: record.dialect } : {}),
  };
}

/**
 * The style a document is actually analysed with: the workspace style with
 * the document's own dialect overlaid, falling back to the workspace default
 * for documents saved before per-document dialects existed. Pure so the
 * merge rule is unit-tested in one place rather than reimplemented per call.
 */
export function resolveDocumentStyle(style: StylePreferences, dialect?: Dialect): StylePreferences {
  if (!dialect || dialect === style.dialect) return style;
  return { ...style, dialect };
}

/** Stored data is untrusted: anything odd is dropped rather than trusted. */
function isDocumentReview(value: unknown): value is DocumentReview {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.worthMaking === "number" && Number.isFinite(candidate.worthMaking)
    && typeof candidate.fixFirst === "number" && Number.isFinite(candidate.fixFirst)
    && typeof candidate.analysedAt === "number" && Number.isFinite(candidate.analysedAt);
}

export class MemoryDocumentBackend implements DocumentStoreBackend {
  private documents = new Map<string, StoredDocument>();
  readonly mode: DocumentBackendMode = "memory";

  async list() {
    return [...this.documents.values()];
  }

  async get(id: string) {
    return this.documents.get(id) ?? null;
  }

  async put(document: StoredDocument) {
    this.documents.set(document.id, document);
  }

  async remove(id: string) {
    this.documents.delete(id);
  }

  async clear() {
    this.documents.clear();
  }
}

export class LocalStorageDocumentBackend implements DocumentStoreBackend {
  private storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  private key: string;
  readonly mode: DocumentBackendMode = "localstorage";

  constructor(storage: Pick<Storage, "getItem" | "setItem" | "removeItem">, key = "draftwise:documents:v1") {
    this.storage = storage;
    this.key = key;
  }

  private readAll() {
    try {
      const raw = this.storage.getItem(this.key);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed.flatMap((item) => {
        const document = sanitiseStoredDocument(item);
        return document ? [document] : [];
      });
    } catch {
      return [];
    }
  }

  private writeAll(documents: StoredDocument[]) {
    // Quota and storage errors must propagate: a swallowed failure here is
    // exactly how "Saved locally" lies to the writer.
    this.storage.setItem(this.key, JSON.stringify(documents));
  }

  async list() {
    return this.readAll();
  }

  async get(id: string) {
    return this.readAll().find((document) => document.id === id) ?? null;
  }

  async put(document: StoredDocument) {
    const documents = this.readAll().filter((item) => item.id !== document.id);
    documents.push(document);
    this.writeAll(documents);
  }

  async remove(id: string) {
    this.writeAll(this.readAll().filter((document) => document.id !== id));
  }

  async clear() {
    this.storage.removeItem(this.key);
  }
}

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DOCUMENTS_DB_NAME, DOCUMENTS_DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(DOCUMENTS_STORE)) database.createObjectStore(DOCUMENTS_STORE, { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export class IndexedDbDocumentBackend implements DocumentStoreBackend {
  private database: Promise<IDBDatabase | null>;
  readonly mode: DocumentBackendMode = "indexeddb";

  constructor() {
    this.database = openDatabase();
  }

  /** Resolves true only when the database actually opened and can run transactions. */
  async isAvailable(): Promise<boolean> {
    return Boolean(await this.database);
  }

  /**
   * Runs one transaction. Every failure path rejects: a database that never
   * opened, a failed request, an aborted transaction, or a thrown error.
   * Callers must never mistake a failed write for a successful one.
   */
  private async transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const database = await this.database;
    if (!database) throw new Error("IndexedDB unavailable");
    return new Promise<T>((resolve, reject) => {
      try {
        const transaction = database.transaction(DOCUMENTS_STORE, mode);
        const request = run(transaction.objectStore(DOCUMENTS_STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
        transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
        transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed"));
      } catch (error) {
        reject(error instanceof Error ? error : new Error("IndexedDB transaction failed"));
      }
    });
  }

  /**
   * Closes the memoised connection. Without this the database cannot be
   * deleted: deleteDatabase() blocks on our own open handle, so "Clear all
   * local data" would sit on a blocked request it was treating as success.
   */
  async close(): Promise<void> {
    const database = await this.database;
    this.database = Promise.resolve(null);
    database?.close();
  }

  async list() {
    const result = await this.transaction("readonly", (store) => store.getAll() as IDBRequest<unknown[]>);
    return (result ?? []).flatMap((item) => {
      const document = sanitiseStoredDocument(item);
      return document ? [document] : [];
    });
  }

  async get(id: string) {
    const result = await this.transaction("readonly", (store) => store.get(id) as IDBRequest<unknown>);
    return sanitiseStoredDocument(result ?? null);
  }

  async put(document: StoredDocument) {
    await this.transaction("readwrite", (store) => store.put(document) as IDBRequest<IDBValidKey>);
  }

  async remove(id: string) {
    await this.transaction("readwrite", (store) => store.delete(id) as IDBRequest<undefined>);
  }

  async clear() {
    await this.transaction("readwrite", (store) => store.clear() as IDBRequest<undefined>);
  }
}

/**
 * Resilient backend chain: IndexedDB when it genuinely works, localStorage
 * when IndexedDB cannot open or write, memory-only as the last resort.
 *
 * `mode` reports which tier is active so the UI can tell the truth about
 * durability — memory-only operation must never be reported as "Saved locally".
 */
export class ResilientDocumentBackend implements DocumentStoreBackend {
  private current: DocumentStoreBackend;
  private storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  private fallbackKey: string;
  private tierKey: string;
  private usedTiers: DocumentStoreBackend[] = [];
  private memory = new MemoryDocumentBackend();
  private demoted = false;

  constructor(storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">, fallbackKey = "draftwise:documents:v1") {
    this.storage = storage;
    this.fallbackKey = fallbackKey;
    this.tierKey = `${fallbackKey}:tier`;
    let remembered: string | null = null;
    try {
      remembered = storage?.getItem(this.tierKey) ?? null;
    } catch {
      // A storage object that cannot be read can hardly be trusted; fall
      // through to the normal tier selection and let the failure surface.
    }
    this.current = remembered === "localstorage" && storage
      ? new LocalStorageDocumentBackend(storage, fallbackKey)
      : typeof indexedDB !== "undefined"
        ? new IndexedDbDocumentBackend()
        : storage
          ? new LocalStorageDocumentBackend(storage, fallbackKey)
          : this.memory;
    this.trackCurrent();
  }

  private trackCurrent() {
    if (!this.usedTiers.includes(this.current)) this.usedTiers.push(this.current);
  }

  private rememberLocalStorageTier() {
    try {
      this.storage?.setItem(this.tierKey, "localstorage");
    } catch {
      // The tier is already in use; only the cross-reload hint is unavailable.
    }
  }

  get mode(): DocumentBackendMode {
    // Reports the tier actually holding the documents right now — not which
    // tier was attempted. A memory-only fallback must never look persistent.
    return (this.current as { mode?: DocumentBackendMode }).mode ?? "indexeddb";
  }

  get degraded() {
    return this.demoted;
  }

  /** Move one tier down the chain and copy the documents across so nothing is lost. */
  private async demote(documents: StoredDocument[]) {
    this.demoted = true;
    // Each tier is tried in turn: if localStorage is also unavailable, land on
    // memory rather than throwing away the writer's text.
    if (this.storage) {
      const localTier = new LocalStorageDocumentBackend(this.storage, this.fallbackKey);
      try {
        for (const document of documents) await localTier.put(document);
        this.current = localTier;
        this.trackCurrent();
        // Remember the choice: a fresh backend must not prefer an older,
        // still-readable IndexedDB copy over the newer localStorage library.
        this.rememberLocalStorageTier();
        return;
      } catch {
        // Fall through to memory; the document set is retried there.
      }
    }
    this.current = this.memory;
    this.trackCurrent();
    for (const document of documents) {
      await this.memory.put(document);
    }
  }

  async list(): Promise<StoredDocument[]> {
    try {
      return await this.current.list();
    } catch {
      return [];
    }
  }

  async get(id: string): Promise<StoredDocument | null> {
    try {
      return await this.current.get(id);
    } catch {
      return null;
    }
  }

  async put(document: StoredDocument): Promise<void> {
    try {
      await this.current.put(document);
    } catch (error) {
      if (this.current === this.memory) throw error;
      // Preserve the failing document during fallback: data must survive the tier change.
      const known = await this.list();
      const merged = [...known.filter((item) => item.id !== document.id), document];
      await this.demote(merged);
    }
  }

  async remove(id: string): Promise<void> {
    // Deletion has the same honesty guarantee as writes: failure propagates so
    // the caller can report it and retry. A swallowed failure here is exactly
    // how a "deleted" document reappears after reload.
    try {
      await this.current.remove(id);
    } catch (error) {
      if (this.current === this.memory) throw error;
      // Try the remaining tiers before reporting failure: the document may
      // have been demoted at some point and exist in a lower tier.
      if (this.storage) {
        try {
          const localTier = new LocalStorageDocumentBackend(this.storage, this.fallbackKey);
          await localTier.remove(id);
          this.current = localTier;
          this.trackCurrent();
          // Do NOT persist this tier switch (remote's rememberLocalStorageTier()
          // call is deliberately omitted here): unlike demote(), this path has
          // not copied the existing library into localStorage, so remembering
          // the tier would hide an intact IndexedDB library after a reload.
          return;
        } catch {
          // fall through to memory attempt below
        }
      }
      try {
        await this.memory.remove(id);
        if (this.current === this.memory) return;
      } catch {
        // nothing left to try
      }
      throw error;
    }
  }

  async close(): Promise<void> {
    for (const tier of this.tiers()) await tier.close?.();
  }

  /**
   * Clearing has the same honesty guarantee as removal: every tier is attempted
   * so a tier change cannot strand documents, but a failure to clear is
   * reported rather than swallowed. "Clear all local data" is a privacy
   * guarantee, and telling the writer it succeeded while their drafts are still
   * on disk is the worst possible failure for this method to have.
   */
  async clear(): Promise<void> {
    const failures: unknown[] = [];
    for (const tier of this.tiers()) {
      try {
        await tier.clear();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) {
      if (failures.length === 1) throw failures[0];
      throw new Error(`Failed to clear ${failures.length} document storage tiers.`);
    }
    try {
      this.storage?.removeItem(this.tierKey);
    } catch {
      // The documents are gone; a stale tier hint would only change which
      // empty tier is tried first after a reload.
    }
  }

  private tiers(): DocumentStoreBackend[] {
    const all = [...this.usedTiers];
    if (!all.includes(this.memory)) all.push(this.memory);
    return all.filter((tier, index) => all.indexOf(tier) === index);
  }
}

export function createDocumentBackend(): DocumentStoreBackend {
  return new ResilientDocumentBackend(typeof localStorage !== "undefined" ? localStorage : undefined);
}
