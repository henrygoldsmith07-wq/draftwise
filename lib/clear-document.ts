/** The document and text that a clear confirmation was opened for. */
export interface ClearDocumentTarget {
  id: string;
  draft: string;
}

/** Clearing is available only after hydration and when there is text to clear. */
export function canRequestClearDocument(loading: boolean, draft: string): boolean {
  return !loading && draft.length > 0;
}

/** A delayed confirmation must never clear a different or newer draft. */
export function clearDocumentTargetMatches(
  target: ClearDocumentTarget | null,
  activeId: string,
  draft: string,
): boolean {
  return target !== null && target.id === activeId && target.draft === draft;
}
