/**
 * Durable record of unresolved cross-tab draft conflicts.
 *
 * When one tab discovers that another tab saved newer text while it held
 * unsaved edits, keeping both exact texts means the unsaved text must survive
 * a reload. localStorage is used for this small record (the drafts already
 * live in IndexedDB): it is read synchronously on load, so the app can offer
 * recovery before the writer can type over the competing version.
 *
 * Conflicts belong to a document, not to the app: two drafts can be in
 * conflict at once. Each record is stored under its document id, so a second
 * conflict can never replace the first one's unsaved text. The old single-key
 * record is migrated on first read and then removed.
 *
 * The record is untrusted data from shared storage: every field is bounded and
 * validated on read, and a malformed record is discarded rather than shown.
 */

/** Legacy single-record key, read only to migrate older workspaces. */
export const CONFLICT_STORAGE_KEY = "draftwise:conflict:v1";
/** Current collection key: { version: 1, records: ConflictRecord[] }. */
export const CONFLICT_RECORDS_STORAGE_KEY = "draftwise:conflicts:v1";
export const MAX_CONFLICT_TEXT_CHARS = 500_000;
export const MAX_CONFLICT_TITLE_CHARS = 500;
export const MAX_CONFLICT_ID_CHARS = 256;
/** A writer can realistically leave a handful of drafts in conflict, not thousands. */
export const MAX_CONFLICT_RECORDS = 25;

export interface ConflictRecord {
  documentId: string;
  /** Text the writer had typed in this tab, not yet saved when the conflict arose. */
  localDraft: string;
  localTitle: string;
  /** Newer text another tab saved, which this tab has not adopted. */
  savedDraft: string;
  savedTitle: string;
  savedUpdatedAt: number;
  detectedAt: number;
}

export type ConflictMode = "keep-both" | "keep-mine" | "use-saved";

type KeyValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function conflictStorage(): KeyValueStorage | null {
  try {
    return (globalThis as { localStorage?: KeyValueStorage }).localStorage ?? null;
  } catch {
    return null;
  }
}

function validText(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_CONFLICT_TEXT_CHARS;
}

/** Validate every field of an untrusted stored record before it reaches the UI. */
function validRecord(value: unknown): ConflictRecord | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.documentId !== "string" || !record.documentId || record.documentId.length > MAX_CONFLICT_ID_CHARS) return null;
  if (!validText(record.localDraft) || !validText(record.savedDraft)) return null;
  if (typeof record.localTitle !== "string" || record.localTitle.length > MAX_CONFLICT_TITLE_CHARS) return null;
  if (typeof record.savedTitle !== "string" || record.savedTitle.length > MAX_CONFLICT_TITLE_CHARS) return null;
  if (typeof record.savedUpdatedAt !== "number" || !Number.isFinite(record.savedUpdatedAt) || record.savedUpdatedAt <= 0) return null;
  if (typeof record.detectedAt !== "number" || !Number.isFinite(record.detectedAt) || record.detectedAt <= 0) return null;
  return {
    documentId: record.documentId,
    localDraft: record.localDraft,
    localTitle: record.localTitle,
    savedDraft: record.savedDraft,
    savedTitle: record.savedTitle,
    savedUpdatedAt: record.savedUpdatedAt,
    detectedAt: record.detectedAt,
  };
}

function serialise(records: ConflictRecord[]): string {
  return JSON.stringify({ version: 1, records });
}

/**
 * Every unresolved conflict, newest first. A malformed collection yields no
 * records: falling back to the legacy single key here could resurrect a
 * decision the writer already made.
 */
export function readConflictRecords(): ConflictRecord[] {
  const storage = conflictStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(CONFLICT_RECORDS_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      const list = parsed && typeof parsed === "object" ? (parsed as { records?: unknown }).records : undefined;
      if (!Array.isArray(list)) return [];
      const seen = new Set<string>();
      const records: ConflictRecord[] = [];
      for (const entry of list) {
        const record = validRecord(entry);
        if (!record || seen.has(record.documentId)) continue;
        seen.add(record.documentId);
        records.push(record);
        if (records.length >= MAX_CONFLICT_RECORDS) break;
      }
      return records;
    }
    // One-time migration of the old single-record format.
    const legacy = storage.getItem(CONFLICT_STORAGE_KEY);
    if (!legacy) return [];
    const migrated = validRecord(JSON.parse(legacy));
    if (!migrated) return [];
    try {
      storage.setItem(CONFLICT_RECORDS_STORAGE_KEY, serialise([migrated]));
      storage.removeItem(CONFLICT_STORAGE_KEY);
    } catch {
      // A quota failure must not lose the record: it is still returned to the
      // caller and can be offered for recovery this session.
    }
    return [migrated];
  } catch {
    return [];
  }
}

/** Single-record accessor retained for callers that only care about one conflict. */
export function readConflictRecord(documentId?: string): ConflictRecord | null {
  const records = readConflictRecords();
  if (!documentId) return records[0] ?? null;
  return records.find((record) => record.documentId === documentId) ?? null;
}

export function writeConflictRecord(record: ConflictRecord): boolean {
  const valid = validRecord(record);
  if (!valid) return false;
  const storage = conflictStorage();
  if (!storage) return false;
  try {
    // Replace only this document's record. Every other document's unsaved text
    // stays in the collection, including across reloads.
    const records = [valid, ...readConflictRecords().filter((item) => item.documentId !== valid.documentId)]
      .slice(0, MAX_CONFLICT_RECORDS);
    storage.setItem(CONFLICT_RECORDS_STORAGE_KEY, serialise(records));
    try {
      storage.removeItem(CONFLICT_STORAGE_KEY);
    } catch {
      // Best effort: the collection is authoritative once written.
    }
    return true;
  } catch {
    // A quota failure must not lose the conflict: the in-memory flag still
    // warns the writer, and recovery remains available this session.
    return false;
  }
}

/** Clear one document's conflict, or every conflict when no id is given. */
export function clearConflictRecord(documentId?: string) {
  const storage = conflictStorage();
  if (!storage) return;
  try {
    if (documentId === undefined) {
      storage.removeItem(CONFLICT_RECORDS_STORAGE_KEY);
      storage.removeItem(CONFLICT_STORAGE_KEY);
      return;
    }
    const records = readConflictRecords().filter((item) => item.documentId !== documentId);
    if (records.length === 0) storage.removeItem(CONFLICT_RECORDS_STORAGE_KEY);
    else storage.setItem(CONFLICT_RECORDS_STORAGE_KEY, serialise(records));
    try {
      const legacy = storage.getItem(CONFLICT_STORAGE_KEY);
      if (legacy) {
        const record = validRecord(JSON.parse(legacy));
        if (record?.documentId === documentId) storage.removeItem(CONFLICT_STORAGE_KEY);
      }
    } catch {
      // The old key is only a migration source; failure here cannot lose the
      // collection update above.
    }
  } catch {
    // Nothing else to do; the in-memory state is cleared either way.
  }
}
