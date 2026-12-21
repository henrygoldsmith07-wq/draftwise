"use client";

import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { Copy, FilePlus2, FileText, History, Search, Trash2, Upload, Download } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { documentMatchesQuery, documentSearchStatus, type DocumentReview, type DocumentSummary, type StoredDocument } from "@/lib/documents";
import { menuFocusIndex } from "@/lib/menu-navigation";
import { formatRelativeTime as formatRelative } from "@/lib/time";

/**
 * What the last analysis found, in the writer's terms.
 *
 * Shown so the list answers "which of my drafts is worth picking up", not just
 * "which did I touch last". It is what the analysis found when the writer last
 * had that draft open, which the wording makes clear rather than presenting a
 * stale number as current.
 */
function reviewLabel(review: DocumentReview | undefined) {
  if (!review) return "Not analysed yet";
  if (review.worthMaking === 0) return "Nothing flagged";
  const fixes = review.fixFirst > 0 ? `, ${review.fixFirst} to fix first` : "";
  return `${review.worthMaking} worth making${fixes} — as of ${formatRelative(review.analysedAt)}`;
}

/** Mark the part of the excerpt the search found, so the match is obvious. */
function HighlightedExcerpt({ text, query }: { text: string; query: string }) {
  const needle = query.trim();
  const index = needle ? text.toLocaleLowerCase().indexOf(needle.toLocaleLowerCase()) : -1;
  if (index < 0) return <>{text}</>;
  return <>{text.slice(0, index)}<mark>{text.slice(index, index + needle.length)}</mark>{text.slice(index + needle.length)}</>;
}

/** Inline destructive confirmation: safe initial focus and a scoped Escape. */
function DeleteConfirmActions({ title, onConfirm, onCancel }: {
  title: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const descriptionId = useId();

  useEffect(() => {
    cancelRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div
      className="delete-confirm-actions"
      role="group"
      aria-label={`Confirm deletion of ${title}`}
      aria-describedby={descriptionId}
      style={{ display: "inline-flex", gap: 3 }}
      onKeyDownCapture={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      <span id={descriptionId} className="sr-only">Delete this draft? Cancel keeps it in your library.</span>
      <Button size="sm" variant="destructive" onClick={onConfirm}>Confirm delete</Button>
      <Button ref={cancelRef} size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
    </div>
  );
}

export function DocumentDashboard({ summaries, documents, activeId, importError, loading, onOpen, onNew, onSample, onDuplicate, onDelete, onImport, onExport, onHistory }: {
  summaries: DocumentSummary[];
  /** Full documents, so search can look past the card's opening excerpt. */
  documents: StoredDocument[];
  activeId: string;
  importError?: string | null;
  /** True while the document store is hydrating: show a skeleton, never an
   * empty list that reads as "you have nothing" before storage answers. */
  loading: boolean;
  onOpen: (id: string) => void;
  onNew: () => void;
  /** Explicit first-run path to the sample text. Never invoked uninvited. */
  onSample: () => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onImport: (file: File) => void;
  onExport: (id: string, format: "txt" | "md" | "pdf") => void;
  onHistory: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const searchInputId = useId();
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [openExportId, setOpenExportId] = useState<string | null>(null);
  const newDocumentRef = useRef<HTMLButtonElement | null>(null);

  const clearSearch = () => {
    setQuery("");
    requestAnimationFrame(() => {
      document.getElementById(searchInputId)?.focus({ preventScroll: true });
    });
  };

  const cancelDelete = (id: string) => {
    setPendingDelete(null);
    requestAnimationFrame(() => {
      document.getElementById(`delete-trigger-${id}`)?.focus({ preventScroll: true });
    });
  };

  const confirmDelete = (id: string) => {
    onDelete(id);
    setPendingDelete(null);
    requestAnimationFrame(() => {
      const nextDocument = document.querySelector<HTMLButtonElement>(".document-card-main");
      const target = nextDocument ?? newDocumentRef.current;
      target?.focus({ preventScroll: true });
    });
  };

  const openExportMenu = (id: string, key: string, trigger: HTMLButtonElement) => {
    const dropdown = trigger.closest<HTMLElement>(".export-dropdown");
    const items = Array.from(dropdown?.querySelectorAll<HTMLButtonElement>(".dropdown-item") ?? []);
    const index = menuFocusIndex(key, -1, items.length);
    if (index === null) return;
    setOpenExportId(id);
    requestAnimationFrame(() => items[index]?.focus());
  };

  const selectExport = (id: string, format: "txt" | "md" | "pdf", item: HTMLButtonElement) => {
    const trigger = item.closest<HTMLElement>(".export-dropdown")?.querySelector<HTMLButtonElement>("button");
    onExport(id, format);
    setOpenExportId(null);
    trigger?.focus();
  };

  // Fresh installs (and writers who deleted everything) own no words yet.
  // That is the moment for an explicit choice — blank page or sample —
  // instead of foreign prose or a bare empty state.
  const isFresh = !loading && summaries.every((document) => document.wordCount === 0);
  // Searching every draft's full text is work the keystroke should not wait on:
  // the input updates immediately and the result list catches up.
  const deferredQuery = useDeferredValue(query);
  // First use and a search with no results are different states. Search mode
  // owns the result panel, so the welcome and no-results panels never overlap.
  const hasSearch = deferredQuery.trim().length > 0;
  const documentsById = useMemo(() => new Map(documents.map((document) => [document.id, document])), [documents]);
  const filtered = useMemo(() => {
    const needle = deferredQuery.trim();
    if (!needle) return summaries;
    const lower = needle.toLocaleLowerCase();
    return summaries.filter((summary) => {
      const document = documentsById.get(summary.id);
      // A summary without its document can only be older state than the list
      // itself; fall back to the cheap fields rather than dropping the row.
      return document
        ? documentMatchesQuery(document, needle)
        : summary.title.toLocaleLowerCase().includes(lower) || summary.excerpt.toLocaleLowerCase().includes(lower);
    });
  }, [deferredQuery, summaries, documentsById]);
  // With a query, the card shows the passage that matched rather than the
  // opening line, which is the one part of the draft search already found.
  const excerptFor = (summary: DocumentSummary) => {
    const plain = <>{summary.excerpt || "Empty draft"}</>;
    const needle = deferredQuery.trim();
    const source = needle ? documentsById.get(summary.id) : undefined;
    if (!source) return plain;
    const index = source.draft.toLocaleLowerCase().indexOf(needle.toLocaleLowerCase());
    if (index < 0) return plain;
    // Render the matched passage as a real <mark> element (React text nodes,
    // never HTML injection) so a full-text search visibly lands somewhere.
    const radius = 60;
    const from = Math.max(0, index - radius);
    const to = Math.min(source.draft.length, index + needle.length + radius);
    return <>
      {from > 0 ? "…" : ""}
      {source.draft.slice(from, index).replace(/\s+/gu, " ")}
      <mark>{source.draft.slice(index, index + needle.length)}</mark>
      {source.draft.slice(index + needle.length, to).replace(/\s+/gu, " ")}
      {to < source.draft.length ? "…" : ""}
    </>;
  };

  // Merge note: keep our always-present sr-only `role="alert"` for import
  // errors (announces changes without double-announcing the visible message)
  // and our inline `excerptFor`, which already marks the full-text match with
  // surrounding context. The remote `HighlightedExcerpt`/`matchingExcerpt`
  // pair renders the same match via a shared helper; it stays defined above but
  // is redundant with the inline renderer, so this side's version is used.
  return <section className="full-view"><div className="full-view-heading"><div><p className="eyebrow">Your drafts</p><h1>Everything you have written, on this device.</h1><p>Drafts are stored locally in your browser. No account, no sync, no upload.</p></div><div className="heading-actions"><Button ref={newDocumentRef} onClick={onNew}><FilePlus2 size={15} /> New document</Button></div></div><div className="dashboard-toolbar"><label className="dashboard-search"><Search size={15} /><Input id={searchInputId} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search titles and text" aria-label="Search documents" /></label><label className="dashboard-import"><Upload size={14} /> Import .txt or .md<input type="file" accept=".txt,.md,.markdown,text/plain,text/markdown" onChange={(event) => { const file = event.target.files?.[0]; if (file) onImport(file); event.target.value = ""; }} /></label></div><p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{documentSearchStatus(loading, hasSearch, filtered.length)}</p><p className="sr-only" role="alert">{importError ?? ""}</p>{importError ? <div className="import-error">{importError}</div> : null}{loading ? (<><p className="sr-only" role="status">Loading your drafts…</p><div className="document-grid" aria-hidden="true">{[0, 1, 2].map((index) => (<div key={index} className="document-card skeleton-card" data-testid={`skeleton-document-${index}`}><span className="skeleton-line skeleton-line-title" data-testid="skeleton-line-title" /><span className="skeleton-line" data-testid="skeleton-line-excerpt" /><span className="skeleton-line skeleton-line-short" data-testid="skeleton-line-meta" /></div>))}</div></>) : null}{!loading && isFresh && !hasSearch ? (<div className="welcome-panel"><h2>Start with a blank page.</h2><p>Draftwise opens here, on your documents — never inside sample text pretending to be your draft. Write something of your own, or load the sample to see what analysis looks like.</p><div className="welcome-actions"><Button onClick={onNew}><FilePlus2 size={15} /> Start writing</Button><Button variant="outline" onClick={onSample}>Try the sample text</Button></div></div>) : null}{!loading ? <div className="document-grid">{filtered.map((document) => <article key={document.id} className={`document-card ${document.id === activeId ? "is-active" : ""}`}><button type="button" className="document-card-main" onClick={() => onOpen(document.id)}><span className="document-card-title"><FileText size={15} /> {document.title}</span><span className="document-card-excerpt">{excerptFor(document)}</span><span className="document-card-meta">{document.wordCount.toLocaleString("en-GB")} words · edited {formatRelative(document.updatedAt)}</span>{document.goals || document.dialect ? <span className="document-card-meta">Goals: {[document.goals?.audience, document.goals?.intent, document.goals?.tone].filter(Boolean).join(" · ")}{document.dialect ? ` · ${document.dialect === "en-GB" ? "British English" : "American English"}` : ""}</span> : null}<span className={document.review && document.review.worthMaking > 0 ? "document-card-review has-work" : "document-card-review"}>{reviewLabel(document.review)}</span>{document.id === activeId ? <Badge className="local-badge">Open</Badge> : null}</button><div className="document-card-actions">
  <Button size="sm" variant="ghost" aria-label={`Version history for ${document.title}`} onClick={() => onHistory(document.id)}>
    <History size={13} />
  </Button>
  <Button size="sm" variant="ghost" aria-label={`Duplicate ${document.title}`} onClick={() => onDuplicate(document.id)}>
    <Copy size={13} />
  </Button>
  <div
    className={`export-dropdown${openExportId === document.id ? " open" : ""}`}
    onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpenExportId(null);
    }}
    onKeyDown={(event) => {
      if (openExportId !== document.id) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpenExportId(null);
        event.currentTarget.querySelector<HTMLButtonElement>("button")?.focus();
        return;
      }
      if (event.key === "Tab") {
        setOpenExportId(null);
        return;
      }
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".dropdown-item"));
      const currentIndex = items.indexOf(event.target as HTMLButtonElement);
      if (currentIndex < 0) return;
      const nextIndex = menuFocusIndex(event.key, currentIndex, items.length);
      if (nextIndex === null) return;
      event.preventDefault();
      event.stopPropagation();
      items[nextIndex]?.focus();
    }}
  >
    <Button
      size="sm"
      variant="ghost"
      id={`export-trigger-${document.id}`}
      aria-label={`Export ${document.title}`}
      aria-haspopup="menu"
      aria-expanded={openExportId === document.id}
      aria-controls={`export-menu-${document.id}`}
      title="Export options"
      onClick={(event) => {
        if (event.detail === 0) {
          openExportMenu(document.id, "ArrowDown", event.currentTarget);
          return;
        }
        setOpenExportId((current) => current === document.id ? null : document.id);
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          event.stopPropagation();
          openExportMenu(document.id, event.key, event.currentTarget);
        }
      }}
    >
      <Download size={13} />
    </Button>
    <div
      className="dropdown-menu"
      role="menu"
      id={`export-menu-${document.id}`}
      aria-labelledby={`export-trigger-${document.id}`}
    >
      <button
        className="dropdown-item"
        role="menuitem"
        tabIndex={-1}
        onClick={(event) => selectExport(document.id, "md", event.currentTarget)}
      >
        Export as Markdown (.md)
      </button>
      <button
        className="dropdown-item"
        role="menuitem"
        tabIndex={-1}
        onClick={(event) => selectExport(document.id, "txt", event.currentTarget)}
      >
        Export as Plain Text (.txt)
      </button>
      <button
        className="dropdown-item"
        role="menuitem"
        tabIndex={-1}
        onClick={(event) => selectExport(document.id, "pdf", event.currentTarget)}
      >
        Export as PDF (.pdf)
      </button>
    </div>
  </div>
  {pendingDelete === document.id ? (
    <DeleteConfirmActions
      title={document.title}
      onConfirm={() => confirmDelete(document.id)}
      onCancel={() => cancelDelete(document.id)}
    />
  ) : (
    <Button
      id={`delete-trigger-${document.id}`}
      size="sm"
      variant="ghost"
      aria-label={`Delete ${document.title}`}
      onClick={() => setPendingDelete(document.id)}
    >
      <Trash2 size={13} />
    </Button>
  )}
</div></article>)}</div> : null}{!loading && filtered.length === 0 && (!isFresh || hasSearch) ? <div className="empty-suggestions"><div className="empty-icon"><FileText size={22} /></div><h3>No documents match</h3><p>{hasSearch ? "Try a different search term." : "Create your first draft to get started."}</p>{hasSearch ? <Button type="button" size="sm" variant="outline" className="dashboard-clear-search" onClick={clearSearch}>Clear search</Button> : null}</div> : null}</section>;
}
