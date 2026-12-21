"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createDocumentBackend, summariseDocuments, type DocumentSummary, type DocumentReview, type StoredDocument } from "@/lib/documents";
import { DocumentLifecycle, type DocumentSaveStatus, type DocumentsSeed } from "@/lib/document-lifecycle";
import { createCrossTabTransport } from "@/lib/cross-tab-sync";
import type { ConflictMode } from "@/lib/conflict-recovery";

/**
 * Thin React adapter over DocumentLifecycle, which owns the document state,
 * identity and persistence. The editor reads `active` and reports changes;
 * nothing here duplicates lifecycle logic.
 *
 * The lifecycle instance is created once via a lazy state initializer rather
 * than a render-phase ref write, so React's render rules stay satisfied.
 *
 * `preferredActiveId` is workspace metadata (the last-opened document). When it
 * names a document that still exists, reopening Draftwise restores it; when it
 * is stale, the lifecycle falls back to the most recently edited document.
 */
export function useDocuments(seed: DocumentsSeed, ready = true, preferredActiveId?: string) {
  const [lifecycle] = useState(() => new DocumentLifecycle(createDocumentBackend(), seed));
  const state = useSyncExternalStore(lifecycle.subscribe, lifecycle.getSnapshot, lifecycle.getSnapshot);

  // Load only once the caller says its seed is authoritative. `load` memoizes
  // its own promise, so repeat calls are harmless and the first
  // `preferredActiveId` wins — which is the last-opened document at hydration.
  useEffect(() => {
    if (ready) void lifecycle.load(seed, preferredActiveId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seed identity changes every render; load is memoized and takes the first call only.
  }, [lifecycle, ready]);

  // Page exit: flush queued writes so closing the tab cannot lose work.
  useEffect(() => {
    const flushSync = () => lifecycle.flushSync();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        lifecycle.flushSync();
        return;
      }
      // Coming back to a background tab: an event may have been missed while
      // the tab was suspended. Reconcile the active document from storage with
      // the same conservative adoption rule.
      const id = lifecycle.activeId;
      if (!id) return;
      void lifecycle.store.get(id).then((incoming) => {
        if (incoming) lifecycle.adoptExternalDocument(incoming);
      });
    };
    const onFocus = () => {
      const id = lifecycle.activeId;
      if (!id) return;
      void lifecycle.store.get(id).then((incoming) => {
        if (incoming) lifecycle.adoptExternalDocument(incoming);
      });
    };
    window.addEventListener("beforeunload", flushSync);
    window.addEventListener("pagehide", flushSync);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("beforeunload", flushSync);
      window.removeEventListener("pagehide", flushSync);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      lifecycle.flushSync();
    };
  }, [lifecycle]);

  // Cross-tab coordination. A write in another tab carries only the id and
  // stamp; the document is read back from the shared store, never trusted from
  // the message. lifecycle.adoptExternalDocument applies the conservative merge
  // (newer wins only when this tab has no unsaved edits).
  useEffect(() => {
    const transport = createCrossTabTransport();
    if (!transport) return;
    const origin = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const unsubscribeWrite = lifecycle.subscribeToWrites((document) => {
      transport.post({
        origin,
        id: document.id,
        updatedAt: document.updatedAt,
        draft: document.draft,
        title: document.title,
      });
    });
    const unsubscribeListen = transport.listen(async (message) => {
      if (message.origin === origin) return;
      const incoming = await lifecycle.store.get(message.id);
      if (!incoming) return;
      // The stamp in the message is only a hint; a stale transport event must
      // not adopt an older on-disk copy over newer local work.
      lifecycle.adoptExternalDocument(incoming);
    });
    return () => {
      unsubscribeWrite();
      unsubscribeListen();
    };
  }, [lifecycle]);

  const active = useMemo(
    () => state.documents.find((document) => document.id === state.activeId) ?? null,
    [state.activeId, state.documents],
  );
  const summaries = useMemo(() => summariseDocuments(state.documents) as DocumentSummary[], [state.documents]);

  // Lifecycle methods are instance state that must keep their `this`: returning
  // bare references and calling them detached crashes the render (this.state is
  // undefined). Every method is wrapped so callers cannot destructure them
  // into a broken call.
  return {
    documents: state.documents,
    summaries,
    active: active as StoredDocument | null,
    activeId: state.activeId,
    hydrated: state.hydrated,
    saveStatus: state.saveStatus as DocumentSaveStatus,
    storageMode: state.storageMode,
    documentSaveFailure: state.documentSaveFailure,
    memoryOnlyWarning: state.memoryOnlyWarning,
    crossTabConflict: state.crossTabConflict,
    pendingConflicts: state.pendingConflicts,
    pendingConflict: state.pendingConflict,
    acknowledgeCrossTabConflict: useCallback((documentId?: string) => lifecycle.acknowledgeCrossTabConflict(documentId), [lifecycle]),
    recoverConflict: useCallback((mode: ConflictMode, documentId?: string) => lifecycle.recoverConflict(mode, documentId), [lifecycle]),
    open: useCallback((id: string) => lifecycle.open(id), [lifecycle]),
    updateActive: useCallback((patch: Partial<Pick<StoredDocument, "title" | "draft" | "goals" | "dialect">>, snapshot?: "autosave" | "manual" | "import") => lifecycle.updateActive(patch, snapshot), [lifecycle]),
    recordReview: useCallback((review: DocumentReview) => lifecycle.recordReview(review), [lifecycle]),
    updateDocument: useCallback((id: string, patch: Partial<Pick<StoredDocument, "title" | "draft" | "review" | "goals" | "dialect">>, snapshot?: "autosave" | "manual" | "import") => lifecycle.updateDocument(id, patch, snapshot), [lifecycle]),
    createNew: useCallback((title?: string, draft?: string, goals?: StoredDocument["goals"], dialect?: StoredDocument["dialect"]) => lifecycle.createNew(title, draft, goals, dialect), [lifecycle]),
    duplicate: useCallback((id: string) => lifecycle.duplicate(id), [lifecycle]),
    remove: useCallback((id: string) => lifecycle.remove(id), [lifecycle]),
    saveSnapshot: useCallback((reason?: "autosave" | "manual" | "import") => lifecycle.saveSnapshot(reason), [lifecycle]),
    restoreSnapshot: useCallback((documentId: string, snapshotId: string) => lifecycle.restoreSnapshot(documentId, snapshotId), [lifecycle]),
    duplicateSnapshot: useCallback((documentId: string, snapshotId: string) => lifecycle.duplicateSnapshot(documentId, snapshotId), [lifecycle]),
    clearAll: useCallback((freshSeed?: DocumentsSeed) => lifecycle.clearAll(freshSeed), [lifecycle]),
    replaceAll: useCallback((documents: StoredDocument[], activeId?: string) => lifecycle.replaceAll(documents, activeId), [lifecycle]),
    mergeAll: useCallback((documents: StoredDocument[]) => lifecycle.mergeAll(documents), [lifecycle]),
    // The live store, so "Clear all local data" reaches the tier that is
    // actually holding the drafts (IndexedDB) rather than a fresh
    // localStorage backend over a key the app no longer writes to.
    backend: lifecycle.store,
    flush: useCallback(() => lifecycle.flush(), [lifecycle]),
  };
}
