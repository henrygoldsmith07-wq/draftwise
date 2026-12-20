"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EditorWorkspace } from "@/components/draftwise/EditorWorkspace";
import { DocumentDashboard } from "@/components/draftwise/DocumentDashboard";
import { OfflineNotice } from "@/components/draftwise/OfflineNotice";
import { VersionHistoryView } from "@/components/draftwise/VersionHistoryView";
import { ExtensionGuide } from "@/components/draftwise/ExtensionGuide";
import { InsightsView } from "@/components/draftwise/InsightsView";
import { ProviderSettingsDialog } from "@/components/draftwise/ProviderSettingsDialog";
import { KeyboardShortcutsOverlay } from "@/components/draftwise/dialogs/KeyboardShortcutsOverlay";
import { NewDraftDialog as NewDraftDialogComponent } from "@/components/draftwise/dialogs/NewDraftDialog";
import { ClearDataDialog as ClearDataDialogComponent } from "@/components/draftwise/dialogs/ClearDataDialog";
import { ClearDocumentDialog } from "@/components/draftwise/dialogs/ClearDocumentDialog";
import { ConflictRecoveryDialog } from "@/components/draftwise/dialogs/ConflictRecoveryDialog";
import { FindReplaceDialog } from "@/components/draftwise/dialogs/FindReplaceDialog";
import { CommandPalette } from "@/components/draftwise/dialogs/CommandPalette";
import type { ConflictMode, ConflictRecord } from "@/lib/conflict-recovery";
import { paletteKeyAllowed, type PaletteCommand } from "@/lib/command-palette";
import {
  clampMatchIndex,
  findMatches,
  findMatchesWithOverflow,
  findStatus,
  matchIndexFromCaret,
  replaceAll as replaceAllMatches,
  replaceAllAnnouncement,
  replaceOne,
  stepMatchIndex,
  type FindOptions,
  type TextMatch,
} from "@/lib/find-replace";
import { LiveRegionAnnouncer } from "@/components/draftwise/utilities/LiveRegionAnnouncer";
import { SkipLink } from "@/components/draftwise/utilities/SkipLink";
import { SplashScreen } from "@/components/draftwise/loading/SplashScreen";
import { DocumentDashboardSkeleton } from "@/components/draftwise/loading/DocumentDashboardSkeleton";
import { EditorSkeleton } from "@/components/draftwise/loading/EditorSkeleton";
import { PageLayout } from "@/components/draftwise/PageLayout";
import { RailNavigation } from "@/components/draftwise/navigation/RailNavigation";
import { TopBar } from "@/components/draftwise/topbar/TopBar";
import { applyIssueReplacements, getIssueDismissalKey, getOpenIssues } from "@/lib/issue-actions";
import { canApplyRewritePreview, canCopyRewritePreview, canRetryRewritePreview, rewritePreviewForDocument, rewritePreviewForDraft, STALE_REWRITE_MESSAGE } from "@/lib/rewrite-retry";
import { buildSuggestionState, filterByCategory, filterByTier, filterableCategories, ruleFamily, sortForReview, type CategoryFilter, type TierFilter } from "@/lib/suggestions";
import { acceptAllKeyAllowed, issueForReviewAction, reviewActionForKey, reviewAnnouncement as reviewAnnouncementFor, reviewNoAutomaticChangeAnnouncement, rewriteEscapeAllowed, saveKeyAllowed, shortcutsKeyAllowed, stepReviewIndex } from "@/lib/review-navigation";
import { clearAllLocalData } from "@/lib/clear-local-data";
import { copyTextToClipboard } from "@/lib/clipboard";
import { canRequestClearDocument, clearDocumentTargetMatches, type ClearDocumentTarget } from "@/lib/clear-document";
import { recordAcceptance, recordDismissal, recordRuleControl } from "@/lib/writing-profile";
import { rewriteActionsFor, significantRewriteInstruction } from "@/lib/rewrite-actions";
import { captureBaseline, scoreProgress, type InsightBaseline } from "@/lib/insight-progress";
import { ACTIVITY_STORAGE_KEY } from "@/lib/writing-activity";
import { ActivityFoldTracker } from "@/lib/activity-fold";
import { buildBackup, readRawActivityLog, serializeBackup, type RestorableBackup } from "@/lib/backup";
import { shouldShowBackupReminder } from "@/lib/backup-reminder";
import { resolveDocumentStyle } from "@/lib/documents";
import { WritingActivityStore } from "@/lib/activity-store";
import { downloadFile, exportAsMarkdown, exportAsPDFWrapper, exportAsText, importDocument, oversizedImport } from "@/lib/import-export";
import { useDocuments } from "@/hooks/useDocuments";
import { useAnalysis } from "@/hooks/useAnalysis";
import { useDraftPersistence } from "@/hooks/useDraftPersistence";
import { DocumentHistoryStore } from "@/lib/document-history";
import { THEME_COLORS } from "@/lib/theme-colors";
import { createRewriteRetryArgs, useRewrite } from "@/hooks/useRewrite";
import { useSelection } from "@/hooks/useSelection";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useInstallPrompt } from "@/hooks/useInstallPrompt";
import { noteServiceWorkerUnavailable, registerServiceWorker, shouldRegisterServiceWorker } from "@/lib/service-worker";
import { getAiReviewStatus, type Dialect, type PrioritisedIssue, type ProviderSettings, type StylePreferences, type WritingGoals, type WritingIssue } from "@/packages/types/src";
import { DEFAULT_WORKSPACE } from "@/packages/types/src";
import { showToast, ToastProvider } from "@/components/draftwise/utilities/Toast";

const SAMPLE_DOCUMENT = `The best writing systems make the next sentence easier to write. Draftwise keeps your words private by default, then gives you a clear path from rough idea to finished copy.

It catches repeatd words, extra spaces  and common spelling slips as you draft. You can also ask a model to improve clarity, shorten a paragraph, or make the tone more confident — using your own API key.

The result is a calmer writing loop: notice one useful change, accept it when it helps, and keep your voice intact.`;

type WorkspaceView = "home" | "write" | "insights" | "extension" | "history";

export default function Home() {
  const initialWorkspace = useMemo(() => DEFAULT_WORKSPACE(), []);
  const { workspace, hydrated, saveStatus, saveError, updateWorkspace, setWorkspace, saveNow, clearLocalData: clearPersistedData } = useDraftPersistence(initialWorkspace);
  
  // Document content lives in exactly one state system: the document store.
  // The editor reads documents.active and writes back through updateActive;
  // workspace holds only global configuration plus activeDocumentId metadata.
  // A fresh install seeds an empty draft, never sample prose. The sample used
  // to be the seed, so first run opened the editor cursor-deep in foreign text
  // presented as the writer's own draft. The sample still exists as an
  // explicit action (loadSampleDocument); it is never persisted uninvited.
  // Own the one-time browser install event for the whole app lifetime.
  // Settings is presence-mounted only while open, so its section cannot
  // capture an event that arrives before the writer opens Settings.
  const installPrompt = useInstallPrompt();
  const documents = useDocuments({ title: "Untitled draft", draft: "" }, hydrated, workspace.activeDocumentId);
  const draftText = documents.active?.draft ?? "";
  const draftTitle = documents.active?.title ?? "Untitled draft";
  // Goals belong to the document being written, not to the app globally: an
  // academic essay and a casual email need different audiences, intents and
  // tones. The workspace copy remains as the default that new documents start
  // from (and the fallback for documents saved before per-document goals
  // existed), so the writer's most recent choice carries forward.
  const activeGoals = documents.active?.goals ?? workspace.goals;
  // The spelling dialect follows the document like its goals do: the learned
  // profile stays global, but US-client and UK-journal drafts stop fighting
  // over one switch. The workspace copy is the sticky default for new
  // documents and the fallback for older ones.
  const activeStyle = useMemo(
    () => resolveDocumentStyle(workspace.style, documents.active?.dialect),
    [documents.active, workspace.style],
  );
  // Undo/redo is scoped per document: each document owns its own stack, so
  // switching documents can never expose one document's text to another's undo.
  // The store is a proper external store: mutations notify React through
  // useSyncExternalStore, never through render-time refs or effect setState.
  const [historyStore] = useState(() => new DocumentHistoryStore());
  const activeId = documents.activeId || "draft";
  const historySnapshot = useSyncExternalStore(
    historyStore.subscribe,
    useCallback(() => historyStore.snapshot(activeId), [activeId, historyStore]),
    useCallback(() => historyStore.snapshot(activeId), [activeId, historyStore]),
  );
  // Persist the last-opened document as workspace metadata so reopening
  // Draftwise restores it. Stale IDs fall back safely inside lifecycle.load().
  const storedActiveId = useRef<string | null>(null);
  useEffect(() => {
    if (!documents.activeId || documents.activeId === storedActiveId.current) return;
    storedActiveId.current = documents.activeId;
    updateWorkspace({ activeDocumentId: documents.activeId });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- metadata sync only
  }, [documents.activeId]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const registerTextarea = useCallback((element: HTMLTextAreaElement | null) => { textareaRef.current = element; }, []);
  const registerHighlight = useCallback((element: HTMLDivElement | null) => { highlightRef.current = element; }, []);
  // Home first. Opening in the editor used to land a fresh install inside the
  // seeded sample; the dashboard is the honest default, and opening any
  // document still lands in the editor from there.
  const [view, setView] = useState<WorkspaceView>("home");
  const viewStatusRef = useRef<HTMLDivElement>(null);
  const firstViewRef = useRef(true);
  useEffect(() => {
    if (firstViewRef.current) {
      firstViewRef.current = false;
      return;
    }
    // Opening a document or returning from a subview unmounts whatever had
    // focus. Move it to the new view and announce the change; without this a
    // keyboard user starts again at the skip link and a screen reader hears
    // nothing. The live region is always mounted, so its text change is read.
    // preventScroll matters: without it the browser scrolls main's top to the
    // viewport edge, which sits *under* the sticky header and hides the rail.
    document.getElementById("main-content")?.focus({ preventScroll: true });
    if (viewStatusRef.current) {
      const label = view === "write" ? "Editor" : view === "home" ? "Documents"
        : view === "insights" ? "Insights" : view === "history" ? "Version history" : "Extension";
      viewStatusRef.current.textContent = `${label} view.`;
    }
  }, [view]);
  // Rail "new" badges clear on first visit and stay cleared: the stamp lives
  // in the persisted workspace, and each opener writes exactly once — the
  // guard keeps later visits from dirtying state and queuing pointless saves.
  const showInsightsNew = workspace.seenInsightsAt == null;
  const showExtensionNew = workspace.seenExtensionAt == null;
  const openInsights = useCallback(() => {
    setView("insights");
    if (workspace.seenInsightsAt == null) updateWorkspace({ seenInsightsAt: Date.now() });
  }, [updateWorkspace, workspace.seenInsightsAt]);
  const openExtensionGuide = useCallback(() => {
    setView("extension");
    if (workspace.seenExtensionAt == null) updateWorkspace({ seenExtensionAt: Date.now() });
  }, [updateWorkspace, workspace.seenExtensionAt]);
  // Returning writers resume where they left off: once both stores hydrate,
  // a single render-phase adoption moves to the editor when real words exist.
  // A fresh install owns no words (the seed is empty by design), so it stays
  // on the dashboard. This is adoption during render, not setState in an
  // effect, following the same pattern as the dismissal hydration below.
  const [resumed, setResumed] = useState(false);
  if (hydrated && documents.hydrated && !resumed) {
    setResumed(true);
    if (documents.documents.some((document) => document.draft.trim() !== "")) setView("write");
  }
  const [filter, setFilter] = useState<TierFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [activeIssueId, setActiveIssueId] = useState<string | null>(null);
  // Persist dismissals as the writer makes them.
  //
  // Two hazards, both of which destroyed data in earlier attempts:
  //
  // 1. The workspace hydrates from storage after first render, so state starts
  //    empty while storage holds the stored list. Writing immediately would save
  //    the empty list over it.
  // 2. Conversely, adopting storage's list whenever they differ silently reverts
  //    a dismissal the writer just made, because both effects see the same
  //    change.
  //
  // The distinction is timing: adopt storage only during the hydration window,
  // persist afterwards. lastPersisted is the single source of truth for "what
  // storage already has", so the two paths can never both act on one change.
  //
  // The adoption runs during render rather than in an effect. React's "adjust
  // state when a prop changes" pattern is legal there and re-renders
  // immediately without committing the intermediate value; calling setState in
  // an effect body instead commits twice and can cascade.
  const [dismissedIssueKeys, setDismissedIssueKeys] = useState<string[]>(workspace.dismissedIssueKeys ?? []);
  const [dismissalsAdopted, setDismissalsAdopted] = useState(false);
  if (hydrated && !dismissalsAdopted) {
    // Setting state from inside this branch is the supported pattern: React
    // bails out of the intermediate render and re-runs immediately with the new
    // value, so nothing is ever committed in the half-adopted state.
    setDismissalsAdopted(true);
    setDismissedIssueKeys(workspace.dismissedIssueKeys ?? []);
  }
  // After the hydration window the writer's state is authoritative: anything it
  // does that differs from what storage last held is persisted.
  //
  // The baseline is read from `workspace.dismissedIssueKeys` itself rather than
  // mirrored into more state. Workspace is the persisted record, so "what
  // storage already has" is exactly what it holds, and comparing against it
  // directly keeps the two paths from both acting on one change.
  useEffect(() => {
    if (!hydrated) return;
    const stored = workspace.dismissedIssueKeys ?? [];
    const unchanged = stored.length === dismissedIssueKeys.length
      && stored.every((key, index) => key === dismissedIssueKeys[index]);
    if (unchanged) return;
    updateWorkspace({ dismissedIssueKeys });
  }, [hydrated, workspace.dismissedIssueKeys, dismissedIssueKeys, updateWorkspace]);
  // Findings the writer explicitly opened out of the held-back list. Density
  // caps hide these by design; this is the deliberate override that makes the
  // cap inspectable rather than a silent ceiling.
  const [unhiddenIssueIds, setUnhiddenIssueIds] = useState<string[]>([]);
  // Issue ids embed offsets, so they are only meaningful against the text they
  // were computed from. Reset whenever that text is replaced wholesale: a new or
  // imported document, a restored version, the sample, or a clear. In each case
  // the same offsets describe different words, so a surviving id would force-show
  // a finding via alwaysDisplay that the writer never opened — and unlike a
  // dismissal, which is anchored to its surrounding sentence, this id is a bare
  // offset with nothing to match against.
  //
  // Keyed on text rather than document id, because version restore replaces the
  // draft inside the same document and a stale id survives that just the same.
  // Typing does not trip this: the reference is only updated from these paths.
  const unhiddenForText = useRef<string | null>(null);
  // Takes the replacement text rather than reading draftText, because callers
  // invoke this in the same tick as updateDraft and the state has not applied yet.
  const resetUnhidden = useCallback((nextText: string) => {
    unhiddenForText.current = nextText;
    setUnhiddenIssueIds([]);
  }, []);
  const [reviewedCount, setReviewedCount] = useState(0);
  // Spoken confirmation for keyboard review. Keyboard users get no hover
  // state, so without this a Tab through the list is silent.
  const [reviewAnnouncement, setReviewAnnouncement] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Clear data replaces its Settings trigger, so keep the opener that started
  // the Settings workflow as the logical focus target when that trigger is gone.
  const settingsReturnFocus = useRef<HTMLElement | null>(null);
  // Once the settings dialog has been opened it stays mounted so Radix can
  // animate it closed; before then it costs nothing on first paint.
  const [settingsDialogMounted, setSettingsDialogMounted] = useState(false);
  const openSettings = useCallback(() => {
    settingsReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSettingsDialogMounted(true);
    setSettingsOpen(true);
  }, []);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [newDraftOpen, setNewDraftOpen] = useState(false);
  const [clearDataOpen, setClearDataOpen] = useState(false);
  const [clearDocumentOpen, setClearDocumentOpen] = useState(false);
  const clearDocumentTarget = useRef<ClearDocumentTarget | null>(null);
  // In-draft find and replace. The query is a literal string, never code, and
  // the match list is derived from the same draft the editor renders so a
  // rewrite, restore or cross-tab adoption is reflected on the next render.
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findReplacement, setFindReplacement] = useState("");
  const [findOptions, setFindOptions] = useState<FindOptions>({ matchCase: false, wholeWord: false });
  const [findIndex, setFindIndex] = useState(0);
  // Keyboard command palette. It is mounted only while open, so its query and
  // highlighted row start fresh every time; the page still remembers where the
  // writer came from so closing returns focus there.
  const [paletteOpen, setPaletteOpen] = useState(false);
  const paletteReturnFocus = useRef<HTMLElement | null>(null);
  const openPalette = useCallback(() => {
    paletteReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPaletteOpen(true);
  }, []);
  const changePaletteOpen = useCallback((open: boolean) => {
    setPaletteOpen(open);
    if (!open) {
      window.setTimeout(() => {
        const target = paletteReturnFocus.current;
        if (target && document.contains(target)) target.focus();
        else document.getElementById("main-content")?.focus({ preventScroll: true });
        paletteReturnFocus.current = null;
      }, 0);
    }
  }, []);
  const findMatchResult = useMemo(
    () => (findOpen ? findMatchesWithOverflow(draftText, findQuery, findOptions) : { matches: [], hasMore: false }),
    [draftText, findQuery, findOptions, findOpen],
  );
  const findMatchesList = findMatchResult.matches;
  const findHasMoreMatches = findMatchResult.hasMore;
  // The stored index can go stale: a step with no matches parks it at -1, and
  // a cross-tab adoption or a restore can shrink the list under the open
  // dialog. Derive the usable index so the status never reads "0 of 3" or
  // "7 of 3" and Replace always acts on the match actually shown.
  const activeFindIndex = clampMatchIndex(findIndex, findMatchesList.length);
  // The list is deliberately bounded for large drafts. Only a real match beyond
  // that bound scopes the bulk action; exactly 1,000 matches is still "all".
  const findReplaceAllCapped = findHasMoreMatches;
  // Unresolved cross-tab conflicts open as soon as they are known, including
  // on a fresh load. Dismissal is keyed by document and detection time, so a
  // dismissed conflict stays dismissed until a newer one is detected, while a
  // conflict in another draft still opens its own recovery dialog.
  const [dismissedConflictKeys, setDismissedConflictKeys] = useState<string[]>([]);
  const conflictKey = (record: ConflictRecord) => `${record.documentId}:${record.detectedAt}`;
  const visibleConflicts = documents.pendingConflicts.filter(
    (record) => !dismissedConflictKeys.includes(conflictKey(record)),
  );
  const conflictOpen = visibleConflicts.length > 0;
  const [suggestionsOpen, setSuggestionsOpen] = useState(true);
  const [focusMode, setFocusMode] = useState(false);
  const [customInstruction, setCustomInstruction] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const [systemDark, setSystemDark] = useState(false);
  const { selection, selectedText, updateFromElement, setSelection } = useSelection(draftText);
  const { preview: storedRewritePreview, run: requestRewrite, cancel: cancelRewrite, selectAlternative, editReplacement, resetReplacement, markStale } = useRewrite();
  // Keep the request state when moving around the library, but never expose or
  // apply it in a different document. Identical text in two drafts is not enough
  // to establish ownership: the document id is the boundary. The current draft
  // also controls whether the stored passage still matches, so a stale pause is
  // visible before the writer clicks Apply rather than only after a refusal.
  const rewritePreview = rewritePreviewForDraft(rewritePreviewForDocument(storedRewritePreview, activeId), draftText);
  const analysisState = useAnalysis({ text: draftText, goals: activeGoals, style: activeStyle, settings: workspace.provider, aiEnabled: workspace.aiEnabled, classifier: workspace.classifier ?? null });
  const analysis = analysisState.analysis;
  const issues = analysis.issues;

  useEffect(() => {
    // Each document opens its own history the first time it becomes active.
    // Opening a document never adds its text to another document's undo chain.
    if (!activeId) return;
    historyStore.open(activeId, draftText);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the active document changes
  }, [activeId]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemDark(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  const pendingDraft = useRef<string | null>(null);
  // Both persistence surfaces must be hydrated before anything can honestly
  // be called loaded: workspace settings and the document store hydrate
  // independently, and the editor must not present the seed text as a saved
  // document while the store is still loading.
  const loading = !hydrated || !documents.hydrated;

  // Writing-activity tracking. Keystrokes only flip a flag and stash the text
  // in a ref; a 30-second interval folds additions into the activity store.
  // The store is read through useSyncExternalStore (like the document store),
  // so render never touches storage: the shell still server-renders, and no
  // setState-in-effect exists anywhere on this path. Baselines are per
  // document so switching drafts never credits one document's words to
  // another, and a single tick credits at most a fast typist's output so
  // bulk restores cannot mint a week's worth of words in one go.
  const [activityStore] = useState(() => new WritingActivityStore());
  const activitySummary = useSyncExternalStore(activityStore.subscribe, activityStore.getSnapshot, activityStore.getServerSnapshot);
  const activityRef = useRef(new ActivityFoldTracker());
  // Which document has had its activity baseline seeded. Guarding on it keeps
  // activation a one-time event even though the effect reads the live draft.
  const activatedIdRef = useRef<string | null>(null);
  const docsReady = documents.hydrated;

  // Register the service worker so the deployed app is a real PWA: Chrome
  // only offers to install an app that has one, and without it the app needs
  // the network just to open. Every check Draftwise makes already runs in the
  // browser, so the only thing standing between the writer and a working
  // editor on a train was the page itself.
  //
  // Registration is best-effort and never blocks the first paint. In
  // development it is skipped entirely, because the dev server's module URLs
  // change on every edit and a worker that cached them would serve stale
  // modules to the next person who opened the page.
  useEffect(() => {
    if (!shouldRegisterServiceWorker({
      production: process.env.NODE_ENV === "production",
      hasServiceWorker: typeof navigator !== "undefined" && "serviceWorker" in navigator,
      secureContext: typeof window !== "undefined" && window.isSecureContext,
    })) {
      noteServiceWorkerUnavailable();
      return;
    }
    void registerServiceWorker();
  }, []);

  // Whether the browser believes it has a network, so the writer is told
  // plainly that the local checks are still running.
  const online = useOnlineStatus();

  useEffect(() => {
    if (!hydrated || !docsReady) return;
    activityStore.hydrate(window.localStorage);
    // Closing the tab between ticks used to discard up to 30 seconds of
    // typed words: the interval was the only path that ever folded them in.
    // The fold below runs on the same interval and once on pagehide, so the
    // week's count survives a closed tab. A second invocation finds no
    // pending keystrokes and is a no-op, so overlapping handlers are safe.
    let lastTick = Date.now();
    const fold = (activeMs: number) => {
      lastTick = Date.now();
      const result = activityRef.current.fold();
      if (!result || result.credited === 0) return;
      activityStore.record(window.localStorage, result.credited, activeMs);
    };
    const timer = window.setInterval(() => fold(30_000), 30_000);
    // Attribute only time actually spent: the exit fold credits the slice
    // since the previous fold, never a full extra interval.
    const onActivityHide = () => fold(Math.min(Math.max(0, Date.now() - lastTick), 30_000));
    window.addEventListener("pagehide", onActivityHide);
    return () => { window.clearInterval(timer); window.removeEventListener("pagehide", onActivityHide); };
  }, [hydrated, docsReady, activeId, activityStore]);

  // Activating a document closes the previous document's fold window and seeds
  // the new baseline from its existing text. Without this, pending keystrokes
  // were folded against the next document's word count and lost.
  useEffect(() => {
    if (!hydrated || !docsReady || !activeId) return;
    if (activatedIdRef.current === activeId) return;
    activatedIdRef.current = activeId;
    const pending = activityRef.current.fold();
    if (pending && pending.credited > 0) {
      activityStore.record(window.localStorage, pending.credited, 0);
    }
    activityRef.current.activate(activeId, draftText);
  }, [hydrated, docsReady, activeId, draftText, activityStore]);

  const updateDraft = useCallback((next: string, recordHistory = true) => {
    // Until both stores have hydrated there is no active document to write to,
    // and updateActive silently no-ops — the editor is disabled during that
    // window, but rewrite/import paths can still land here. Hold the value and
    // apply it once hydration completes so no work is discarded.
    if (loading) {
      pendingDraft.current = next;
      return;
    }
    documents.updateActive({ draft: next });
    activityRef.current.ensureBaseline(activeId, documents.active?.draft ?? "");
    activityRef.current.noteEdit(activeId, next);
    if (recordHistory) {
      historyStore.commit(activeId, next);
    }
  }, [activeId, documents, historyStore, loading]);

  // Apply anything held while the document store was still loading.
  useEffect(() => {
    if (loading || pendingDraft.current === null) return;
    const held = pendingDraft.current;
    pendingDraft.current = null;
    documents.updateActive({ draft: held });
    historyStore.commit(activeId, held);
  }, [loading, documents, activeId, historyStore]);

  const updateGoals = useCallback((patch: Partial<WritingGoals>) => {
    cancelRewrite();
    const next = { ...activeGoals, ...patch };
    documents.updateActive({ goals: next });
    updateWorkspace((current) => ({ ...current, goals: next }));
  }, [activeGoals, cancelRewrite, documents, updateWorkspace]);

  const updateDialect = useCallback((dialect: Dialect) => {
    cancelRewrite();
    documents.updateActive({ dialect });
    updateWorkspace((current) => ({ ...current, style: { ...current.style, dialect } }));
  }, [cancelRewrite, documents, updateWorkspace]);

  const updateStyle = useCallback((style: StylePreferences) => {
    cancelRewrite();
    updateWorkspace({ style });
  }, [cancelRewrite, updateWorkspace]);

  const updateProvider = useCallback((provider: ProviderSettings) => {
    cancelRewrite();
    updateWorkspace({ provider });
  }, [cancelRewrite, updateWorkspace]);

  const updateAiEnabled = useCallback((aiEnabled: boolean) => {
    if (!aiEnabled) cancelRewrite();
    updateWorkspace({ aiEnabled });
  }, [cancelRewrite, updateWorkspace]);

  const openIssues = useMemo(
    () => getOpenIssues(issues, dismissedIssueKeys, draftText),
    [issues, dismissedIssueKeys, draftText],
  );
  const suggestions = useMemo(
    () => buildSuggestionState({
      issues: openIssues,
      goals: activeGoals,
      style: activeStyle,
      dismissedKeys: dismissedIssueKeys,
      text: draftText,
      // Reuse the document parsed during analysis instead of parsing the
      // whole draft a second time on every keystroke. Only do so when the
      // analysis belongs to this exact text: a stale token graph would
      // misplace context-based findings.
      document: analysis.analysedText === draftText ? analysis.document : undefined,
      unhiddenIssueIds,
    }),
    [activeGoals, activeStyle, analysis.analysedText, analysis.document, dismissedIssueKeys, openIssues, draftText, unhiddenIssueIds],
  );
  const visibleIssues = useMemo(
    () => sortForReview(filterByTier(filterByCategory(suggestions.displayed, categoryFilter), filter)),
    [categoryFilter, filter, suggestions.displayed],
  );

  // Keep the document list's review signal current with what we just found.
  // Only stored, never re-derived by the list view, so opening the dashboard
  // does not mean re-analysing every draft the writer has.
  //
  // Guarded by the values themselves rather than by effect dependencies: the
  // hook returns a fresh object every render, so depending on it re-ran this
  // effect on every render, and writing on every render is an update loop.
  const recordedReviewRef = useRef<string | null>(null);
  useEffect(() => {
    const fixFirst = suggestions.report.byTier["fix-first"];
    const worthMaking = suggestions.changesWorthMaking;
    // Key on the analysis result, not the live draft length: the latter changed
    // on every keystroke and queued a storage write and a second render per
    // character. Analysis is debounced, so this now fires once per finished pass.
    const key = `${activeId}:${analysis.analysedText}:${worthMaking}:${fixFirst}`;
    if (recordedReviewRef.current === key) return;
    recordedReviewRef.current = key;
    documents.recordReview({ worthMaking, fixFirst, analysedAt: Date.now() });
  }, [activeId, documents, analysis.analysedText, suggestions.changesWorthMaking, suggestions.report.byTier]);

  // Insights progress: the baseline is captured when the document becomes
  // active, so the writer sees what their editing actually changed.
  const baselineKeyRef = useRef<string | null>(null);
  const [insightBaseline, setInsightBaseline] = useState<InsightBaseline | null>(null);
  const baselineReady = !analysisState.isAnalysing && analysis.analysedText === draftText;
  useEffect(() => {
    if (!baselineReady) return;
    const key = documents.activeId || "single";
    if (baselineKeyRef.current === key) return;
    baselineKeyRef.current = key;
    setInsightBaseline(captureBaseline(analysis, openIssues));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baselineReady, documents.activeId]);
  const progress = useMemo(
    () => (insightBaseline && baselineReady ? scoreProgress(insightBaseline, analysis, openIssues) : []),
    [analysis, baselineReady, insightBaseline, openIssues],
  );

  const currentActiveIssueId = useMemo(
    () => activeIssueId && openIssues.some((issue) => issue.id === activeIssueId) ? activeIssueId : null,
    [activeIssueId, openIssues],
  );

  const advanceFocus = useCallback((issues: PrioritisedIssue[], handled: WritingIssue) => {
    setReviewedCount((count) => count + 1);
    // Move to the *next* suggestion, not the first one.
    //
    // This previously took `issues.find(issue => issue.id !== handled.id)`,
    // which is the first element of the list whenever the handled issue is not
    // itself first. Accepting card 5 of 12 threw the writer back to card 1, so
    // Ctrl+Enter looped over the same two suggestions instead of walking the
    // draft, and the count climbed while nothing new was reviewed.
    const index = issues.findIndex((issue) => issue.id === handled.id);
    const next = index === -1
      // The handled issue is no longer in the visible list (it was resolved, or
      // filtered out). Stay where the writer was rather than jumping to the top.
      ? issues[0]
      : issues[index + 1] ?? issues[0];
    if (!next) {
      setActiveIssueId(null);
      return;
    }
    setActiveIssueId(next.id);
    window.setTimeout(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(next.start, next.end);
    }, 0);
  }, []);

  const acceptIssue = useCallback((issue: WritingIssue) => {
    if (!issue.replacement || issue.replacement === issue.original || draftText.slice(issue.start, issue.end) !== issue.original) return;
    updateDraft(`${draftText.slice(0, issue.start)}${issue.replacement}${draftText.slice(issue.end)}`);
    // Acting on a suggestion is evidence too. Dismissal learning alone could
    // only ever suppress a rule, so a family the writer accepted every time
    // looked exactly like one they had never seen.
    updateWorkspace((current) => ({ ...current, style: recordAcceptance(current.style, issue) }));
    advanceFocus(visibleIssues, issue);
    window.setTimeout(() => { textareaRef.current?.focus(); textareaRef.current?.setSelectionRange(issue.start, issue.start + issue.replacement.length); }, 0);
  }, [advanceFocus, updateDraft, updateWorkspace, visibleIssues, draftText]);

  const dismissIssue = useCallback((issue: WritingIssue) => {
    setDismissedIssueKeys((current) => [...new Set([...current, getIssueDismissalKey(issue, draftText)])]);
    // The Writing Profile learns from repeated dismissals of the same type.
    updateWorkspace((current) => ({ ...current, style: recordDismissal(current.style, issue) }));
    advanceFocus(visibleIssues, issue);
  }, [advanceFocus, draftText, updateWorkspace, visibleIssues]);

  const acceptAll = useCallback(() => {
    const next = applyIssueReplacements(draftText, visibleIssues);
    if (next !== draftText) {
      // Checkpoint first: bulk-applying suggestions is a major operation.
      documents.saveSnapshot("manual");
      updateDraft(next);
      // Bulk acceptance is the strongest evidence of all: the writer read a set
      // of suggestions and took every one. Recorded per family so a single
      // sweep can cross the threshold for the kinds they actually act on.
      updateWorkspace((current) => {
        let style = current.style;
        for (const issue of visibleIssues) style = recordAcceptance(style, issue);
        return { ...current, style };
      });
      // A bulk rewrite must not happen silently: the live region tells a
      // screen-reader user the draft moved, and the empty case says why the
      // keypress changed nothing, so it never reads as a broken key.
      setReviewAnnouncement("Bulk accept applied to this draft.");
    } else {
      setReviewAnnouncement("Nothing to accept: no visible suggestion has an automatic change.");
    }
    setActiveIssueId(null);
  }, [documents, updateDraft, updateWorkspace, visibleIssues, draftText]);

  const applyHistory = useCallback((next: string | null) => {
    if (next !== null) {
      cancelRewrite();
      updateDraft(next, false);
      resetUnhidden(next);
      setSelection({ start: 0, end: 0 });
      setActiveIssueId(null);
    }
  }, [cancelRewrite, resetUnhidden, setSelection, updateDraft]);

  const undo = useCallback(() => {
    applyHistory(historyStore.undo(activeId || "draft"));
  }, [activeId, applyHistory, historyStore]);
  const redo = useCallback(() => {
    applyHistory(historyStore.redo(activeId || "draft"));
  }, [activeId, applyHistory, historyStore]);

  const recoverDocumentConflict = useCallback((mode: ConflictMode, documentId?: string) => {
    const record = documentId === undefined
      ? documents.pendingConflict
      : documents.pendingConflicts.find((item) => item.documentId === documentId);
    const replacesActiveDraft = Boolean(
      record
      && record.documentId === documents.activeId
      && documents.documents.some((document) => document.id === record.documentId),
    );
    // recoverConflict applies the in-memory replacement before its first await.
    // A false result can therefore mean the follow-up flush failed, not that
    // the old text is still active; reset against the captured saved text either way.
    void documents.recoverConflict(mode, documentId);
    if (mode === "use-saved" && replacesActiveDraft && record) {
      resetUnhidden(record.savedDraft);
      setSelection({ start: 0, end: 0 });
      setActiveIssueId(null);
    }
  }, [documents, resetUnhidden, setSelection]);

  const runRewrite = useCallback((label: string, instruction: string) => {
    if (!selectedText.trim()) return;
    // Significant rewrites ask the provider for genuinely different
    // alternatives; small fixes stay single-answer. The preview still decides.
    const action = rewriteActionsFor(selectedText, activeGoals, activeStyle).find((candidate) => candidate.label === label);
    const finalInstruction = action?.significant ? significantRewriteInstruction(instruction) : instruction;
    void requestRewrite({ label, instruction: finalInstruction, text: selectedText, selection, goals: activeGoals, style: activeStyle, settings: workspace.provider, aiEnabled: workspace.aiEnabled, documentId: activeId, draft: draftText });
  }, [activeGoals, activeId, activeStyle, requestRewrite, selectedText, selection, draftText, workspace.provider, workspace.aiEnabled]);

  const applyRewrite = useCallback((insert: boolean) => {
    // Check identity here as well as in the derived preview: this handler is the
    // final write barrier, and must remain safe if its inputs are ever rewired.
    if (!rewritePreviewForDocument(rewritePreview, activeId) || !rewritePreview || !canApplyRewritePreview(rewritePreview)) return;
    const { start, end } = rewritePreview.selection;
    if (draftText.slice(start, end) !== rewritePreview.original) {
      // The draft moved on after this preview was requested, so applying at the
      // stored offsets could corrupt the writer's text. Refusing used to cancel
      // the whole preview silently, discarding wording the writer edited by hand
      // with no explanation — a click that reads as a broken button. Pause the
      // apply with the reason instead and keep the wording visible and copyable.
      markStale(STALE_REWRITE_MESSAGE);
      return;
    }
    // Checkpoint before a significant rewrite: replacing a large selection is
    // exactly the kind of change worth being able to undo from history.
    const selectedLength = end - start;
    if (selectedLength >= 200 || rewritePreview.source === "ai") documents.saveSnapshot("manual");
    const next = insert ? `${draftText.slice(0, end)}\n${rewritePreview.replacement}${draftText.slice(end)}` : `${draftText.slice(0, start)}${rewritePreview.replacement}${draftText.slice(end)}`;
    updateDraft(next);
    setSelection(insert ? { start: end + 1, end: end + 1 + rewritePreview.replacement.length } : { start, end: start + rewritePreview.replacement.length }, next.length);
    cancelRewrite();
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }, [activeId, cancelRewrite, documents, markStale, rewritePreview, setSelection, updateDraft, draftText]);

  const retryRewrite = useCallback(() => {
    if (!rewritePreview || !canRetryRewritePreview(rewritePreview)) return;
    void requestRewrite({ ...createRewriteRetryArgs(rewritePreview, workspace.provider), draft: rewritePreview.draft ?? draftText });
  }, [requestRewrite, rewritePreview, workspace.provider, draftText]);

  const copyRewrite = useCallback(() => {
    // Copy stays available on a stale preview: it is read-only, and it is the
    // recovery path for wording the writer edited by hand after the draft moved.
    if (rewritePreview && canCopyRewritePreview(rewritePreview)) {
      void copyTextToClipboard(rewritePreview.replacement, navigator.clipboard).then((result) => {
        if (result === "copied") {
          showToast({ message: "Rewrite copied to your clipboard.", type: "success" });
        } else {
          showToast({
            message: result === "unavailable"
              ? "Clipboard copying is unavailable here. Select the rewrite wording and copy it manually."
              : "Your browser blocked the copy. Select the rewrite wording and copy it manually.",
            type: "error",
          });
        }
      });
    }
  }, [rewritePreview]);

  // New documents start from the writer's current goals: the workspace copy
  // is the sticky default, so a new draft opens with the audience, intent and
  // tone the writer last chose rather than a factory reset.
  const defaultGoals = workspace.goals;
  const defaultDialect = workspace.style.dialect;
  const startNewDocument = useCallback((title?: string) => {
    cancelRewrite();
    // Callers include onClick handlers, which pass the click event as the
    // first argument. Only a real string may be used as the document title.
    const requestedTitle = typeof title === "string" ? title.trim() : "";
    const document = documents.createNew(requestedTitle || "Untitled draft", "", defaultGoals, defaultDialect);
    // The new document opens its own history with its blank text as the base
    // state: the previous document's content can never be undone into it.
    historyStore.open(document.id, document.draft);
    setSelection({ start: 0, end: 0 });
    setDismissedIssueKeys([]);
    setActiveIssueId(null);
    // A new document means the writer is writing: land them in the editor.
    setView("write");
    resetUnhidden(document.draft);
  }, [cancelRewrite, defaultDialect, defaultGoals, documents, resetUnhidden, setSelection, historyStore]);

  const newDocument = useCallback(() => {
    if (!(documents.active?.draft ?? "").trim()) {
      startNewDocument();
      return;
    }
    setNewDraftOpen(true);
  }, [documents.active, startNewDocument]);

  /**
   * The one canonical save: flush the active document and the global workspace
   * configuration together. "Saved" is only reported when both persistence
   * surfaces confirm their writes; a failure on either reports failure while
   * the text stays in memory and retryable.
   */
  const saveAll = useCallback(async () => {
    // Await the document writes: saveStatus is React state updated by flush(),
    // so reading it on the next line used to report success for a failed write.
    const writesSucceeded = await documents.flush();
    const settingsResult = saveNow();
    if (!settingsResult.ok) return settingsResult;
    if (!writesSucceeded) return { ok: false as const, error: "Could not save the document locally." };
    return { ok: true as const };
  }, [documents, saveNow]);

  const clearDocument = useCallback(() => {
    cancelRewrite();
    updateDraft("");
    setSelection({ start: 0, end: 0 });
    setDismissedIssueKeys([]);
    setActiveIssueId(null);
    resetUnhidden("");
  }, [cancelRewrite, resetUnhidden, setSelection, updateDraft]);

  const requestClearDocument = useCallback(() => {
    if (!canRequestClearDocument(loading, draftText)) return;
    clearDocumentTarget.current = { id: activeId, draft: draftText };
    setClearDocumentOpen(true);
  }, [activeId, draftText, loading]);

  const changeClearDocumentOpen = useCallback((open: boolean) => {
    setClearDocumentOpen(open);
    if (!open) clearDocumentTarget.current = null;
  }, []);

  const confirmClearDocument = useCallback(() => {
    const target = clearDocumentTarget.current;
    if (!target) {
      setClearDocumentOpen(false);
      return;
    }
    if (!clearDocumentTargetMatches(target, activeId, draftText)) {
      clearDocumentTarget.current = null;
      setClearDocumentOpen(false);
      showToast({ message: "The draft changed before clearing. Nothing was cleared; review the current text and try again.", type: "error" });
      return;
    }
    clearDocument();
    clearDocumentTarget.current = null;
    setClearDocumentOpen(false);
  }, [activeId, clearDocument, draftText]);

  /**
   * The explicit sample path, from the welcome panel or the editor. Unlike the
   * seed (which must stay empty), this is the writer asking for sample prose —
   * so it arrives in its own clearly-titled document and lands in the editor,
   * leaving the current draft untouched.
   */
  const loadSampleDocument = useCallback(() => {
    cancelRewrite();
    const document = documents.createNew("Sample draft", SAMPLE_DOCUMENT, defaultGoals, defaultDialect);
    historyStore.open(document.id, document.draft);
    setSelection({ start: 0, end: 0 });
    setDismissedIssueKeys([]);
    setActiveIssueId(null);
    setView("write");
    resetUnhidden(document.draft);
  }, [cancelRewrite, defaultDialect, defaultGoals, documents, resetUnhidden, setSelection, historyStore]);

  const openDocument = useCallback((id: string) => {
    const target = documents.documents.find((document) => document.id === id);
    if (!target) {
      showToast({ message: "That document is no longer in this library. Nothing was opened or changed. Return to Documents and choose an available draft.", type: "error" });
      return false;
    }
    if (id === documents.activeId) {
      setView("write");
      return true;
    }
    // Flush any pending edit of the current document before switching so a
    // pending write can never land on the document being opened.
    void documents.flush();
    cancelRewrite();
    documents.open(id);
    // Opening a document opens (or reuses) its own history. Nothing is ever
    // appended to the previous document's undo chain here.
    historyStore.open(id, target.draft);
    setSelection({ start: 0, end: 0 });
    setDismissedIssueKeys([]);
    setActiveIssueId(null);
    // Offset-derived finding ids can collide when two drafts have identical
    // text. Clear the held-back overrides at the document boundary so opening
    // another draft cannot inherit the previous draft's review choices.
    resetUnhidden(target.draft);
    setView("write");
    return true;
  }, [cancelRewrite, documents, setSelection, historyStore, resetUnhidden]);

  const importFromFile = useCallback((file: File) => {
    // Refuse an oversized file before reading it. `file.text()` loads the whole
    // file into memory, so checking afterwards meant a huge file was fully read
    // and only then rejected.
    const tooLarge = oversizedImport(file);
    if (tooLarge) {
      setImportError(tooLarge);
      return;
    }
    void file.text().then((content) => {
      const result = importDocument(file.name, content);
      if (!result.ok) {
        setImportError(result.error);
        return;
      }
      setImportError(null);
      const document = documents.createNew(result.title, result.text, defaultGoals, defaultDialect);
      historyStore.open(document.id, document.draft);
      activityRef.current.replace(document.id, result.text);
      setDismissedIssueKeys([]);
      setActiveIssueId(null);
      setSelection({ start: 0, end: 0 });
      setView("write");
      resetUnhidden(result.text);
    }).catch(() => {
      setImportError("That file could not be read. Try selecting it again.");
    });
  }, [defaultDialect, defaultGoals, documents, resetUnhidden, historyStore, setSelection]);

  const exportDocument = useCallback((id: string, format: "txt" | "md" | "pdf") => {
    const target = documents.documents.find((document) => document.id === id);
    if (!target) {
      showToast({ message: "That document could not be found, so nothing was exported. Your other drafts are unchanged. Return to Documents and choose an available draft.", type: "error" });
      return;
    }
    if (format === "pdf") {
      void exportAsPDFWrapper(target.title, target.draft).then((result) => {
        if (!result.success) showToast({ message: `Could not prepare “${target.title}” as a PDF. Your draft is unchanged. Try Markdown or Plain Text instead.`, type: "error" });
      });
      return;
    }
    try {
      const file = format === "md" ? exportAsMarkdown(target.title, target.draft) : exportAsText(target.title, target.draft);
      downloadFile(file);
    } catch {
      const label = format === "md" ? "Markdown" : "Plain Text";
      showToast({ message: `Could not start the ${label} download for “${target.title}”. Your draft is unchanged. Check your browser’s download settings and try again.`, type: "error" });
    }
  }, [documents.documents]);

  /**
   * Backup reminder: drafts live only in this browser, so writers with real
   * work get one calm nudge to export a backup they own. "Later" snoozes for
   * a week; a download handoff (here or in settings) stamps lastBackupAt and
   * silences the nudge for a month. The writer still confirms the file saved.
   */
  const totalLibraryWords = useMemo(
    () => documents.summaries.reduce((sum, document) => sum + (document.wordCount || 0), 0),
    [documents.summaries],
  );
  const showBackupReminder = !loading && view === "home" && shouldShowBackupReminder({
    totalWords: totalLibraryWords,
    lastBackupAt: workspace.lastBackupAt,
    snoozedAt: workspace.backupReminderSnoozedAt,
  });
  const markBackupExported = useCallback(() => {
    updateWorkspace({ lastBackupAt: Date.now(), backupReminderSnoozedAt: undefined });
  }, [updateWorkspace]);
  // Declared next to readBackupActivityRaw below (which it needs):
  // exportBackupFromReminder. See below.
  const snoozeBackupReminder = useCallback(() => {
    updateWorkspace({ backupReminderSnoozedAt: Date.now() });
  }, [updateWorkspace]);

  const duplicateDocument = useCallback((id: string) => {
    const copy = documents.duplicate(id);
    if (!copy) {
      showToast({ message: "That document could not be found, so nothing was duplicated. Your current draft and review are unchanged. Return to Documents and choose an available draft.", type: "error" });
      return;
    }
    // The duplicate's history starts from its copied text only.
    historyStore.open(copy.id, copy.draft);
    setSelection({ start: 0, end: 0 });
    setDismissedIssueKeys([]);
    setActiveIssueId(null);
    // A duplicate is a new document boundary even when its text is identical.
    resetUnhidden(copy.draft);
    setView("write");
  }, [documents, setSelection, historyStore, resetUnhidden]);

  const deleteDocument = useCallback((id: string) => {
    const target = documents.documents.find((document) => document.id === id);
    if (!target) {
      showToast({ message: "That document could not be found, so nothing was deleted. Your current draft and review are unchanged. Return to Documents and choose an available draft.", type: "error" });
      return;
    }
    const wasActive = id === documents.activeId;
    // The lifecycle promotes the first remaining document, or a fresh blank one.
    const nextActive = wasActive
      ? documents.documents.find((document) => document.id !== id)
      : null;
    // Drop the deleted document's undo history so its text cannot reappear.
    const title = target.title;
    historyStore.remove(id);
    void documents.remove(id).then(
      (result) => {
        if (!result.ok) {
          showToast({
            message: `Could not delete “${title}” from this browser. ${result.error} Press Ctrl/Cmd+S to retry.`,
            type: "error",
          });
        }
      },
      () => {
        showToast({
          message: `Could not delete “${title}” from this browser. Press Ctrl/Cmd+S to retry.`,
          type: "error",
        });
      },
    );
    if (!wasActive) return;
    // The lifecycle guarantees a real active document after deletion; mirror it.
    setDismissedIssueKeys([]);
    setActiveIssueId(null);
    setSelection({ start: 0, end: 0 });
    resetUnhidden(nextActive?.draft ?? "");
  }, [documents, setSelection, historyStore, resetUnhidden]);

  // Document content lives in exactly one state system (the document store),
  // so no mirror or repair effect is needed: the editor reads documents.active
  // directly and every edit writes back through updateActive.
  useEffect(() => {
    if (documents.active) historyStore.open(documents.active.id, documents.active.draft);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open is idempotent per document
  }, [documents.active?.id]);

  const onAddToDictionary = useCallback((word: string) => {
    const value = word.trim();
    if (!value) return;
    updateWorkspace((current) => ({ ...current, style: { ...current.style, personalDictionary: [...new Set([...current.style.personalDictionary, value])] } }));
    setDismissedIssueKeys((current) => [...new Set([...current, ...issues.filter((issue) => issue.original === word).map((entry) => getIssueDismissalKey(entry, draftText))])]);
  }, [draftText, issues, updateWorkspace]);

  const ruleControl = useCallback((ruleId: string, action: "reduce" | "off") => {
    updateWorkspace((current) => {
      const style = current.style;
      const ignoredRuleIds = action === "off" ? [...new Set([...style.ignoredRuleIds, ruleFamily(ruleId)])] : style.ignoredRuleIds;
      const reducedRuleIds = action === "reduce" ? [...new Set([...style.reducedRuleIds, ruleFamily(ruleId)])] : style.reducedRuleIds;
      return { ...current, style: recordRuleControl({ ...style, ignoredRuleIds, reducedRuleIds }, ruleFamily(ruleId), action) };
    });
    setActiveIssueId(null);
  }, [updateWorkspace]);

  const applyGroup = useCallback((groupIssues: WritingIssue[]) => {
    // Only offered when every occurrence is the same edit; still validated
    // span by span before anything is written.
    const actionable = groupIssues.filter((issue) => issue.replacement && issue.replacement !== issue.original && draftText.slice(issue.start, issue.end) === issue.original);
    if (!actionable.length) return;
    const next = applyIssueReplacements(draftText, actionable);
    if (next === draftText) return;
    documents.saveSnapshot("manual");
    updateDraft(next);
    setDismissedIssueKeys((current) => [...new Set([...current, ...groupIssues.map((entry) => getIssueDismissalKey(entry, draftText))])]);
    setReviewedCount((count) => count + 1);
    setActiveIssueId(null);
  }, [documents, updateDraft, draftText]);

  const dismissGroup = useCallback((groupIssues: WritingIssue[]) => {
    setDismissedIssueKeys((current) => [...new Set([...current, ...groupIssues.map((entry) => getIssueDismissalKey(entry, draftText))])]);
    setActiveIssueId(null);
    // A bulk dismissal is a stronger signal than a single one, and the Writing
    // Profile is what turns repeated dismissals into "show fewer of this". Without
    // this, dismissing thirty findings at once taught the profile nothing while
    // dismissing them one at a time would have dampened the family.
    updateWorkspace((current) => {
      let style = current.style;
      for (const entry of groupIssues) style = recordDismissal(style, entry);
      return { ...current, style };
    });
  }, [draftText, updateWorkspace]);

  const scrollEditor = useCallback(() => {
    if (textareaRef.current && highlightRef.current) {
      highlightRef.current.scrollTop = textareaRef.current.scrollTop;
      highlightRef.current.scrollLeft = textareaRef.current.scrollLeft;
    }
  }, []);

  const onSelectIssue = useCallback((issue: WritingIssue) => {
    setActiveIssueId(issue.id);
    // A finding from the held-back list is not in openIssues, so there is no
    // card to act on. Unhiding it by id puts exactly that one finding into the
    // review list: the writer reached for it deliberately, and this is the
    // difference between "we held 51 back" being informative and being a dead
    // end. Everything else stays suppressed.
    setUnhiddenIssueIds((current) => (current.includes(issue.id) ? current : [...current, issue.id]));
    window.setTimeout(() => { textareaRef.current?.focus(); textareaRef.current?.setSelectionRange(issue.start, issue.end); }, 0);
  }, []);

  // Jump from a document-level note or outline section to the passage it is
  // about, so whole-draft feedback is navigable rather than abstract.
  const onSelectRange = useCallback((start: number, end: number) => {
    setActiveIssueId(null);
    setSelection({ start, end });
    window.setTimeout(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(start, end);
      textareaRef.current?.scrollIntoView?.({ block: "center" });
    }, 0);
  }, [setSelection]);

  // In-draft find and replace. Opening seeds the query from a short single-line
  // selection, like other editors do, and starts at the first match after the
  // caret. The match list is derived from the draft on screen, so an accepted
  // rewrite or a restored version is searched exactly as the writer sees it.
  const openFind = useCallback(() => {
    const seeded = selectedText && selectedText.length <= 120 && !/[\r\n]/u.test(selectedText)
      ? selectedText
      : findQuery;
    const matches = findMatches(draftText, seeded, findOptions);
    setFindQuery(seeded);
    setFindIndex(matches.length ? matchIndexFromCaret(matches, selection.start) : 0);
    setFindOpen(true);
  }, [draftText, findOptions, findQuery, selectedText, selection.start]);

  const changeFindOpen = useCallback((open: boolean) => {
    setFindOpen(open);
    // Closing hands the writer back to the draft, not to whatever control
    // happened to be focused before the dialog opened.
    if (!open) window.setTimeout(() => textareaRef.current?.focus(), 0);
  }, []);

  const showFindMatch = useCallback((list: TextMatch[], index: number) => {
    const match = list[index];
    const editor = textareaRef.current;
    if (!match || !editor) return;
    editor.setSelectionRange(match.start, match.end);
    // Scroll the textarea without focusing it: focus must stay in the dialog
    // so the writer can keep pressing Enter to step through matches.
    const line = editor.value.slice(0, match.start).split("\n").length - 1;
    const wanted = Math.max(0, line * 24 - editor.clientHeight / 2);
    if (Math.abs(editor.scrollTop - wanted) > 24) editor.scrollTop = wanted;
    scrollEditor();
    window.setTimeout(() => updateFromElement(editor), 0);
  }, [scrollEditor, updateFromElement]);

  // One place selects the current match, so query edits, option toggles, a
  // step, and a replace all keep the same visible selection.
  useEffect(() => {
    if (findOpen) showFindMatch(findMatchesList, activeFindIndex);
  }, [findOpen, findMatchesList, activeFindIndex, showFindMatch]);

  const changeFindQuery = useCallback((value: string) => {
    const matches = findMatches(draftText, value, findOptions);
    setFindQuery(value);
    setFindIndex(matches.length ? matchIndexFromCaret(matches, selection.start) : 0);
  }, [draftText, findOptions, selection.start]);

  const changeFindOption = useCallback((option: "matchCase" | "wholeWord", value: boolean) => {
    const next = { ...findOptions, [option]: value };
    const matches = findMatches(draftText, findQuery, next);
    setFindOptions(next);
    setFindIndex(clampMatchIndex(findIndex, matches.length));
  }, [draftText, findIndex, findOptions, findQuery]);

  const stepFind = useCallback((direction: "next" | "previous") => {
    setFindIndex((current) => stepMatchIndex(current, findMatchesList.length, direction));
  }, [findMatchesList.length]);

  const replaceCurrentMatch = useCallback(() => {
    const match = findMatchesList[activeFindIndex];
    if (!match) return;
    const nextText = replaceOne(draftText, match, findReplacement);
    updateDraft(nextText);
    // Skip past the text just written: replacing "cat" with "cat" must not
    // leave the same match selected forever.
    const after = match.start + findReplacement.length;
    const remaining = findMatches(nextText, findQuery, findOptions);
    const following = remaining.findIndex((entry) => entry.start >= after);
    setFindIndex(following === -1 ? 0 : following);
    setReviewAnnouncement(`Replaced match ${activeFindIndex + 1} of ${findMatchesList.length}.`);
  }, [draftText, activeFindIndex, findMatchesList, findOptions, findQuery, findReplacement, updateDraft]);

  const replaceEveryMatch = useCallback(() => {
    if (!findMatchesList.length) return;
    const count = findMatchesList.length;
    const nextText = replaceAllMatches(draftText, findMatchesList, findReplacement);
    updateDraft(nextText);
    const remaining = findMatches(nextText, findQuery, findOptions);
    setFindIndex(remaining.length ? Math.min(findIndex, remaining.length - 1) : 0);
    setReviewAnnouncement(replaceAllAnnouncement(count, findReplaceAllCapped));
  }, [draftText, findIndex, findMatchesList, findReplaceAllCapped, findOptions, findQuery, findReplacement, updateDraft]);

  const readBackupActivityRaw = useCallback(() => {
    try {
      return window.localStorage.getItem(ACTIVITY_STORAGE_KEY);
    } catch {
      return null;
    }
  }, []);

  // Reminder export lives here (not with the banner state above) because it
  // needs the activity reader. Same file contents as the settings export,
  // plus the reminder stamp and handoff feedback.
  const exportBackupFromReminder = useCallback(() => {
    try {
      const backup = buildBackup({
        documents: documents.documents,
        workspace,
        activity: readRawActivityLog(readBackupActivityRaw()),
      });
      const stamp = new Date().toISOString().slice(0, 10);
      downloadFile({ filename: `draftwise-backup-${stamp}.json`, content: serializeBackup(backup), type: "application/json;charset=utf-8" });
    } catch {
      showToast({ message: "Could not start the backup download. Your drafts and settings are unchanged. Check your browser’s download settings and try again.", type: "error" });
      return;
    }
    markBackupExported();
    showToast({ message: "Backup download started. Confirm the file saved in your browser’s downloads. It contains your API keys, so keep the file private.", type: "success" });
  }, [documents.documents, markBackupExported, readBackupActivityRaw, workspace]);

  // Backup restore: replace the whole library, then reload so every in-memory
  // store (dismissals, undo histories, baselines, review signals) rehydrates
  // from the restored state instead of lingering with pre-restore values.
  // Nothing reloads unless every persistence surface confirms its writes:
  // pending lifecycle writes live in memory and a reload would drop them.
  const restoreBackup = useCallback(async (backup: RestorableBackup, mode: "replace" | "merge") => {
    // Merge keeps everything current and only adds: settings, activity,
    // the open document and its rewrite preview are untouched, and the merged
    // drafts join the live state through the normal path — no reload, nothing
    // at risk. A failed merge must not discard hand-edited replacement wording.
    if (mode === "merge") {
      const merged = await documents.mergeAll(backup.documents);
      if (!merged.ok) return merged;
      const flushed = await documents.flush();
      if (!flushed) return { ok: false as const, error: "The merged drafts could not be saved locally. Nothing was reloaded; retry the restore." };
      return { ok: true as const, merged: merged.merged };
    }
    // Replacement changes the active document, so only this route cancels its preview.
    cancelRewrite();
    const replaced = await documents.replaceAll(backup.documents, backup.workspace.activeDocumentId);
    if (!replaced.ok) return replaced;
    setWorkspace(backup.workspace);
    activityStore.replace(backup.activity, window.localStorage);
    const saved = saveNow();
    if (!saved.ok) {
      // The document library has already been replaced on disk. Reloading now
      // would pair it with the old workspace; leave the writer in the new
      // in-memory state and say exactly what happened instead.
      return { ok: false as const, error: "Documents were restored, but settings could not be saved locally. Close this tab only after exporting a fresh backup." };
    }
    window.location.reload();
    return { ok: true as const };
  }, [activityStore, cancelRewrite, documents, saveNow, setWorkspace]);

  const clearLocalData = useCallback(async () => {
    cancelRewrite();
    // Reset the live store first and await it. A fire-and-forget clear could
    // persist its fresh seed after the sweep below removed the fallback key,
    // leaving a document behind after "cleared everything".
    await documents.clearAll({ title: "Untitled draft", draft: "" });
    clearPersistedData();
    // Kept HEAD's error handling: origin/main's bare await silently reported
    // success even when a store (e.g. IndexedDB in another tab) failed to clear.
    const cleared = await clearAllLocalData({ documentBackend: documents.backend });
    if (!cleared.ok) {
      // A blocked IndexedDB deletion (another tab still open) is returned, not
      // thrown. Closing the dialog here would claim success while the library
      // still exists on disk. Keep the dialog open and surface the errors.
      showToast({ message: `Could not clear every store: ${cleared.errors.join(" ")}`, type: "error" });
      return;
    }
    // Clearing local data clears every undo history too.
    historyStore.clear();
    // The fresh blank draft starts with no held-back review overrides.
    resetUnhidden("");
    setSettingsOpen(false);
    setNewDraftOpen(false);
    setClearDataOpen(false);
    setSelection({ start: 0, end: 0 });
    setDismissedIssueKeys([]);
    setActiveIssueId(null);
  }, [cancelRewrite, clearPersistedData, documents, setSelection, historyStore, resetUnhidden]);

  useEffect(() => {
    const handleShortcuts = (event: KeyboardEvent) => {
      const modifier = event.metaKey || event.ctrlKey;
      const dialogOpen = settingsOpen || shortcutsOpen || newDraftOpen || clearDataOpen || clearDocumentOpen || paletteOpen || findOpen || conflictOpen;
      if (modifier && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (saveKeyAllowed(event, { dialogOpen })) {
          // A deliberate save is a checkpoint the writer can return to later.
          documents.saveSnapshot("manual");
          saveAll();
        }
        return;
      }
      // Conflict recovery is an explicit choice. Neither Draftwise history nor
      // the browser's native undo may change the draft behind the comparison.
      if (conflictOpen && modifier && (event.key.toLowerCase() === "z" || event.key.toLowerCase() === "y")) {
        event.preventDefault();
        return;
      }
      // Undo/redo inside the editor is Draftwise's per-document history. The
      // browser's native textarea undo must be suppressed: it mutates a
      // controlled value outside React state and would corrupt the document.
      const inEditor = event.target === textareaRef.current;
      if (inEditor && modifier && !event.shiftKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        undo();
        return;
      }
      if (inEditor && modifier && (event.shiftKey && event.key.toLowerCase() === "z" || event.key.toLowerCase() === "y")) {
        event.preventDefault();
        redo();
        return;
      }
      // Ctrl/Cmd+K is the single keyboard entry point for every action. It is
      // handled before the general dialog guard so an open palette can close,
      // while paletteKeyAllowed keeps it from opening over another dialog.
      if (modifier && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (paletteKeyAllowed(event, { paletteOpen, dialogOpen })) {
          if (!paletteOpen) openPalette();
          else changePaletteOpen(false);
        }
        return;
      }
      if (settingsOpen || shortcutsOpen || newDraftOpen || clearDataOpen || clearDocumentOpen || paletteOpen) return;
      // Ctrl/Cmd+F belongs to Draftwise's in-draft find, not the browser's
      // page search. The dialog keeps focus while stepping through matches.
      if (modifier && event.key.toLowerCase() === "f" && view === "write" && !conflictOpen) {
        event.preventDefault();
        if (!findOpen) openFind();
        return;
      }
      // Keyboard-driven review. The shortcuts dialog promises the writer can
      // keep their hands on the draft; without these bindings the only way to
      // move between findings, or to accept and ignore one, was the mouse.
      // Guarded inside reviewActionForKey so it never fires while typing;
      // the shared dialog state also covers a body or missing event target.
      const reviewAction = view === "write" && !rewritePreview && !dialogOpen ? reviewActionForKey(event) : null;
      if (reviewAction) {
        event.preventDefault();
        if (reviewAction === "next" || reviewAction === "previous") {
          const current = visibleIssues.findIndex((issue) => issue.id === currentActiveIssueId);
          const index = stepReviewIndex(current === -1 ? null : current, visibleIssues.length, reviewAction);
          const target = issueForReviewAction(visibleIssues, index);
          if (target) {
            setActiveIssueId(target.id);
            setReviewAnnouncement(reviewAnnouncementFor(target, index, visibleIssues.length));
            // Move the caret so the finding is visible in the editor, but do NOT
            // call focus(). An earlier version focused the textarea here, which
            // put focus inside the guarded field and blocked the next press —
            // the review loop advanced exactly once and then went dead.
            window.setTimeout(() => {
              const editor = textareaRef.current;
              if (!editor) return;
              editor.setSelectionRange(target.start, target.end);
              editor.blur();
            }, 0);
          }
          return;
        }
        // Accept/ignore act on the current finding, or the highest-priority one
        // when nothing is selected yet, so the first keypress is never a no-op.
        const current = visibleIssues.findIndex((issue) => issue.id === currentActiveIssueId);
        const target = issueForReviewAction(visibleIssues, current === -1 ? 0 : current);
        if (!target) return;
        if (reviewAction === "accept") {
          if (!target.replacement || target.replacement === target.original) {
            // Nothing safe to insert. Say so rather than silently doing
            // nothing: a keypress with no feedback reads as a broken key.
            setReviewAnnouncement(reviewNoAutomaticChangeAnnouncement(target));
            return;
          }
          acceptIssue(target);
        } else {
          dismissIssue(target);
        }
        return;
      }
      // Accept-all rewrites the whole document, so it owns a distinct binding
      // (Ctrl/Cmd+Shift+Enter) and the same target guard as the review keys,
      // plus context guards the old inline branch lacked. That branch had no
      // view or dialog guard and shared plain Ctrl+Enter with the
      // single-suggestion accept, which claimed it first: Ctrl+Enter
      // bulk-rewrote the active draft from the Documents search box, from
      // other views, and from inside the find and conflict dialogs, while the
      // accept-all the shortcuts dialog advertised never fired in the editor.
      if (acceptAllKeyAllowed(event, { inWriteView: view === "write", rewritePreviewOpen: Boolean(rewritePreview), conflictOpen, dialogOpen })) {
        event.preventDefault();
        acceptAll();
        return;
      }
      // Escape cancels the rewrite preview only when no dialog is open. The
      // dialogs close on the same Escape keydown without stopping propagation,
      // so an unguarded branch dismissed two layers at once and discarded the
      // writer's edited replacement text behind the find or conflict dialog.
      if (rewriteEscapeAllowed(event, { dialogOpen, rewritePreviewOpen: Boolean(rewritePreview) })) { cancelRewrite(); return; }
      if (shortcutsKeyAllowed(event, { dialogOpen, rewritePreviewOpen: Boolean(rewritePreview) })) { event.preventDefault(); setShortcutsOpen(true); }
    };
    window.addEventListener("keydown", handleShortcuts);
    return () => window.removeEventListener("keydown", handleShortcuts);
  }, [acceptAll, acceptIssue, cancelRewrite, changePaletteOpen, clearDataOpen, clearDocumentOpen, conflictOpen, currentActiveIssueId, dismissIssue, documents, findOpen, newDraftOpen, openFind, openPalette, paletteOpen, redo, rewritePreview, saveAll, settingsOpen, shortcutsOpen, undo, view, visibleIssues]);

  const darkMode = workspace.theme === "dark" || (workspace.theme === "system" && systemDark);
  // Radix dialogs portal to document.body, outside .app-shell, so the theme
  // has to ride on the dialog itself for the dark palette to reach it.
  const themeName = darkMode ? "dark" : "light";
  // The palette is a view over the actions that are actually available right
  // now. Draft-only actions are offered only in the editor with no conflict
  // pending, so running one never changes the document behind a recovery
  // dialog. Document ids are prefixed so the dispatcher cannot confuse them
  // with a fixed command id.
  const paletteCommands = useMemo<PaletteCommand[]>(() => {
    const inDraft = view === "write" && !conflictOpen;
    return [
      { id: "go-home", label: "Go to documents", group: "Navigate", keywords: ["dashboard", "library"] },
      { id: "go-write", label: "Go to the editor", group: "Navigate", keywords: ["draft", "write"], enabled: Boolean(documents.active) },
      { id: "go-insights", label: "Open writing insights", group: "Navigate", keywords: ["scores", "report"] },
      { id: "go-history", label: "Open version history", group: "Navigate", keywords: ["versions", "snapshots"], enabled: Boolean(documents.active) },
      { id: "go-extension", label: "Open extension guide", group: "Navigate", keywords: ["browser", "plugin"] },
      { id: "find", label: "Find and replace in this draft", group: "This draft", keywords: ["search"], shortcut: "⌘F", enabled: inDraft, opensDialog: true },
      { id: "save", label: "Save a checkpoint", group: "This draft", keywords: ["save", "snapshot"], shortcut: "⌘S", enabled: inDraft },
      { id: "undo", label: "Undo the last edit", group: "This draft", enabled: inDraft && historySnapshot.canUndo },
      { id: "redo", label: "Redo the last edit", group: "This draft", enabled: inDraft && historySnapshot.canRedo },
      { id: "settings", label: "Open settings", group: "App", keywords: ["api key", "provider", "preferences"], opensDialog: true },
      { id: "shortcuts", label: "Show keyboard shortcuts", group: "App", keywords: ["help", "keys"], shortcut: "?", opensDialog: true },
      { id: "new-draft", label: "Start a new draft", group: "App", keywords: ["create", "blank"], opensDialog: Boolean((documents.active?.draft ?? "").trim()) },
      { id: "sample", label: "Load the sample draft", group: "App", keywords: ["example"] },
      {
        id: "theme",
        label: darkMode ? "Switch to light theme" : "Switch to dark theme",
        group: "App",
        keywords: ["dark", "light", "appearance"],
      },
      ...documents.summaries.map((summary) => ({
        id: `doc:${summary.id}`,
        label: `Open ${summary.title || "Untitled draft"}`,
        group: "Documents",
        keywords: ["document", "draft", "open"],
      })),
    ];
  }, [conflictOpen, darkMode, documents.active, documents.summaries, historySnapshot.canRedo, historySnapshot.canUndo, view]);

  const runPaletteCommand = useCallback((id: string) => {
    if (id.startsWith("doc:")) {
      openDocument(id.slice(4));
      return;
    }
    switch (id) {
      case "go-home": setView("home"); break;
      case "go-write": setView("write"); break;
      case "go-insights": openInsights(); break;
      case "go-history": setView("history"); break;
      case "go-extension": openExtensionGuide(); break;
      case "find": openFind(); break;
      case "save": documents.saveSnapshot("manual"); void saveAll(); break;
      case "undo": undo(); break;
      case "redo": redo(); break;
      case "settings": openSettings(); break;
      case "shortcuts": setShortcutsOpen(true); break;
      case "new-draft": newDocument(); break;
      case "sample": loadSampleDocument(); break;
      case "theme": updateWorkspace({ theme: darkMode ? "light" : "dark" }); break;
      default: break;
    }
  }, [darkMode, documents, loadSampleDocument, newDocument, openDocument, openExtensionGuide, openFind, openInsights, openSettings, redo, saveAll, undo, updateWorkspace]);
  // The theme-color metadata only knows the OS preference. Repoint it at the
  // resolved app theme so an explicit toggle also recolours the browser chrome.
  useEffect(() => {
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
      meta.setAttribute("content", THEME_COLORS[themeName]);
    }
  }, [themeName]);
  // Truthful save state: combines workspace-settings persistence and the
  // document store's own confirmed writes. "Saved locally" appears only after
  // both persisted; degraded storage tiers are named rather than hidden.
  const docSaving = documents.saveStatus === "saving" || saveStatus === "saving";
  const docFailed = documents.saveStatus === "error" || saveStatus === "error";
  const memoryOnly = documents.storageMode === "memory";
  const savedLabel = loading
    ? "Loading local draft…"
    : docFailed
      ? "Could not save locally — your text is still here; we'll retry"
      : memoryOnly
        ? "Storage unavailable — changes are kept only until this tab closes"
        : docSaving
          ? "Saving…"
          : documents.saveStatus === "saved" || saveStatus === "saved"
            ? documents.storageMode === "localstorage"
              ? "Saved locally (fallback storage)"
              : "Saved locally"
            : "Unsaved changes";
  // A newer version from another tab arrived while this tab had unsaved work.
  // Keep the local text (never overwrite either version silently) but say so.
  const conflictLabel = documents.crossTabConflict
    ? documents.pendingConflicts.length > 1
      ? `Another tab has newer text in ${documents.pendingConflicts.length} drafts — your versions are kept; save your choice`
      : "Another tab has newer text — your version is kept; save your choice"
    : savedLabel;
  // The document store's own save failure changed only the visible label,
  // while the workspace saveError already reaches TopBar's polite live
  // region. Announce the document failure too, but once per episode: a
  // retry burst flickers saving/error on every debounced flush, and
  // re-speaking the same failure on each flicker would talk over the
  // writer's typing. A successful flush ends the episode and rearms it.
  const [documentSaveFailure, setDocumentSaveFailure] = useState<string | null>(null);
  const documentSaveFailureSpoken = useRef(false);
  useEffect(() => {
    if (documents.saveStatus === "error") {
      if (!documentSaveFailureSpoken.current) {
        documentSaveFailureSpoken.current = true;
        setDocumentSaveFailure("Could not save this draft locally. Your text is still here; we'll retry.");
      }
    } else if (documents.saveStatus === "saved") {
      documentSaveFailureSpoken.current = false;
      setDocumentSaveFailure(null);
    }
  }, [documents.saveStatus]);
  // Memory-only storage changed only the visible label: a memory-tier write
  // reports "saved", so the top bar's failure region stayed silent while the
  // drafts stopped surviving the tab. Announce the tier once per episode,
  // mirroring the visible label. Gated on documents.hydrated: the store loads
  // only after the workspace has hydrated, so TopBar's mounted region already
  // exists when the text is set, and the pre-load label stays "Loading local
  // draft…" rather than warning about a tier nobody has written to yet.
  const [memoryOnlyWarning, setMemoryOnlyWarning] = useState<string | null>(null);
  const memoryOnlyWarningSpoken = useRef(false);
  useEffect(() => {
    if (!documents.hydrated) return;
    if (documents.storageMode === "memory") {
      if (!memoryOnlyWarningSpoken.current) {
        memoryOnlyWarningSpoken.current = true;
        setMemoryOnlyWarning("Storage unavailable. Changes are kept only until this tab closes.");
      }
    } else if (memoryOnlyWarningSpoken.current) {
      memoryOnlyWarningSpoken.current = false;
      setMemoryOnlyWarning(null);
    }
  }, [documents.storageMode, documents.hydrated]);
  const providerConfigured = Boolean(workspace.provider.apiKey.trim() && workspace.provider.baseUrl.trim() && workspace.provider.model.trim());
  const analysisStatusLabel = getAiReviewStatus(analysis.aiCoverage, workspace.aiEnabled, providerConfigured, analysisState.status);

  // The splash is the unhydrated render. Deriving it avoids an effect that
  // mirrored the same hydration flags into state a render later.
  const shouldShowSplash = !hydrated;
  const shouldShowDashboardSkeleton = loading && view === 'home';
  const shouldShowEditorSkeleton = loading && view === 'write';

  return (
    <PageLayout 
      focusMode={focusMode}
      theme={darkMode ? "dark" : "light"}
      setTheme={(theme) => updateWorkspace({ theme })}
    >
      {/* Skip link for keyboard accessibility */}
      <SkipLink />
      
      {/* Live region for screen reader announcements */}
      <LiveRegionAnnouncer message={reviewAnnouncement} />
      <div ref={viewStatusRef} className="sr-only" role="status" aria-live="polite" />
      {/* Loading is announced from this always-mounted region rather than from
          inside the skeletons: a live region that mounts with text already
          inside is not reliably announced. The text stays empty until
          hydration has painted the region, then appears only while a
          skeleton is on screen. */}
      <div className="sr-only" role="status" aria-live="polite">{hydrated && shouldShowDashboardSkeleton ? "Loading your drafts…" : hydrated && shouldShowEditorSkeleton ? "Loading your editor…" : ""}</div>
      
      {/* Progressive loading states */}
      {shouldShowSplash ? (
        <SplashScreen />
      ) : (
        <>
        <TopBar 
          draftTitle={draftTitle}
          savedLabel={conflictLabel}
          saveError={saveError}
          documentSaveFailure={documentSaveFailure}
          memoryOnlyWarning={memoryOnlyWarning}
          onSaveTitle={(title) => documents.updateActive({ title })}
          onOpenSettings={openSettings}
          hasConflict={documents.pendingConflicts.length > 0}
          onResolveConflict={() => setDismissedConflictKeys([])}
          darkMode={darkMode}
          onThemeChange={(dark) => updateWorkspace({ theme: dark ? "dark" : "light" })}
        />
        <OfflineNotice online={online} />


        <div className="app-body">
          <RailNavigation 
            currentView={view}
            onViewChange={(next) => {
              if (next === "insights") openInsights();
              if (next === "extension") openExtensionGuide();
              setView(next);
            }}
            goals={activeGoals}
            onOpenShortcuts={() => setShortcutsOpen(true)}
            onOpenSettings={openSettings}
            showInsightsNew={showInsightsNew}
            showExtensionNew={showExtensionNew}
          />
  
          <main id="main-content" tabIndex={-1}>
            {/* Kept origin/main's richer backup reminder (Download icon and
                clearer copy/buttons); it still renders the showBackupReminder
                banner with both Export and Snooze actions. */}
            {showBackupReminder ? (
              <div className="backup-banner" role="status">
                <Download size={16} aria-hidden="true" />
                <div>
                  <strong>Keep a copy of your work</strong>
                  <span>Drafts live only in this browser. Export a backup file you own, then store it somewhere private.</span>
                </div>
                <div className="backup-banner-actions">
                  <Button size="sm" onClick={exportBackupFromReminder}>Export backup</Button>
                  <Button size="sm" variant="ghost" onClick={snoozeBackupReminder}>Later</Button>
                </div>
              </div>
            ) : null}
            {shouldShowDashboardSkeleton ? (
              <DocumentDashboardSkeleton />
            ) : (
              view === "home" ? <DocumentDashboard summaries={documents.summaries} documents={documents.documents} activeId={documents.activeId} importError={importError} loading={loading} onOpen={openDocument} onNew={newDocument} onSample={loadSampleDocument} onDuplicate={duplicateDocument} onDelete={deleteDocument} onImport={importFromFile} onExport={exportDocument} onHistory={(id) => { if (openDocument(id)) setView("history"); }} /> : null
            )}
            
            {shouldShowEditorSkeleton ? (
              <EditorSkeleton />
            ) : (
              view === "write" ? <EditorWorkspace documentId={documents.activeId} draft={draftText} loading={loading} goals={activeGoals} style={activeStyle} dialect={activeStyle.dialect} onDialectChange={updateDialect} analysis={analysis} openIssues={openIssues} visibleIssues={visibleIssues} suggestions={suggestions} activeIssueId={currentActiveIssueId} filter={filter} categoryFilter={categoryFilter} categoryOptions={filterableCategories(suggestions.report)} onCategoryFilterChange={setCategoryFilter} analyzing={analysisState.isAnalysing} analysisStatusLabel={analysisStatusLabel} analysisError={analysisState.error} savedLabel={conflictLabel} saveError={saveError} selection={selection} selectedText={selectedText} customInstruction={customInstruction} rewritePreview={rewritePreview} suggestionsOpen={suggestionsOpen} focusMode={focusMode} canUndo={historySnapshot.canUndo} canRedo={historySnapshot.canRedo} registerTextarea={registerTextarea} registerHighlight={registerHighlight} onDraftChange={(event) => updateDraft(event.target.value)} onGoalChange={updateGoals} onFilterChange={setFilter} onSelectionChange={() => updateFromElement(textareaRef.current)} onScroll={scrollEditor} onSelectIssue={onSelectIssue} onAcceptIssue={acceptIssue} onDismissIssue={dismissIssue} onAddToDictionary={onAddToDictionary} onRuleControl={ruleControl} onApplyGroup={applyGroup} onDismissGroup={dismissGroup} reviewedCount={reviewedCount} onAcceptAll={acceptAll} onUndo={undo} onRedo={redo} onRunRewrite={runRewrite} onCustomInstructionChange={setCustomInstruction} onReplaceRewrite={applyRewrite} onCopyRewrite={copyRewrite} onRetryRewrite={retryRewrite} onCancelRewrite={cancelRewrite} onSelectRewriteAlternative={selectAlternative} onEditRewriteReplacement={editReplacement} onResetRewriteReplacement={resetReplacement} onToggleSuggestions={() => setSuggestionsOpen((value) => !value)} onToggleFocusMode={() => setFocusMode((value) => !value)} onNewDocument={newDocument} onClearDocument={requestClearDocument} onLoadSample={loadSampleDocument} onOpenShortcuts={() => setShortcutsOpen(true)} onOpenSettings={openSettings} onSelectRange={onSelectRange} /> : null
            )}
            
            {/* openSettings (HEAD) is kept everywhere so the dialog-mount gate
                stays consistent; the history restore uses both sides' identical
                historyStore.reset(...) call. */}
            {view === "insights" ? <InsightsView analysis={analysis} goals={activeGoals} style={activeStyle} openIssues={openIssues} tierCounts={suggestions.report.byTier} progress={progress} activity={activitySummary} displayed={suggestions.displayed} report={suggestions.report} onBack={() => setView("write")} onOpenSettings={openSettings} onJumpToIssue={(issue) => { setView("write"); onSelectIssue(issue); }} /> : null}
            {view === "history" && documents.active ? <VersionHistoryView document={documents.active} onBack={() => setView("write")} onRestore={(snapshot) => { const before = documents.active?.draft ?? ""; if (!documents.restoreSnapshot(documents.activeId, snapshot.id)) { showToast({ message: "That version could not be restored. Your current draft and review are unchanged.", type: "error" }); return; } historyStore.reset(documents.activeId, [before, snapshot.text]); setSelection({ start: 0, end: 0 }); setActiveIssueId(null); setView("write"); resetUnhidden(snapshot.text); }} onDuplicateSnapshot={(snapshot) => { const copy = documents.duplicateSnapshot(documents.activeId, snapshot.id); if (!copy) { showToast({ message: "That version could not be saved as a new document. Your current draft and review are unchanged.", type: "error" }); return; } historyStore.open(copy.id, copy.draft); setSelection({ start: 0, end: 0 }); setDismissedIssueKeys([]); setActiveIssueId(null); resetUnhidden(copy.draft); setView("write"); }} /> : null}
            {view === "extension" ? <ExtensionGuide onOpenSettings={openSettings} /> : null}
          </main>
        </div>
        </>
      )}
      
      {/* Dialogs are mounted only once opened. They render nothing while closed,
          but mounting them still cost hydration work on every page load — work
          that delayed first paint of the dashboard. HEAD's gating is kept over
          origin/main's eager mounting, and every dialog receives themeName so
          portals stay dark themed (origin/main only passed it to settings). */}
      {settingsOpen || settingsDialogMounted ? <ProviderSettingsDialog open={settingsOpen} installPrompt={installPrompt} onOpenChange={setSettingsOpen} settings={workspace.provider} style={workspace.style} theme={themeName} aiEnabled={workspace.aiEnabled} classifier={workspace.classifier ?? null} onSettingsChange={updateProvider} onClassifierChange={(classifier) => updateWorkspace({ classifier })} onStyleChange={updateStyle} onAiEnabledChange={updateAiEnabled} onForgetKeys={cancelRewrite} onSave={saveNow} onClearData={() => { setSettingsOpen(false); setClearDataOpen(true); }} backupDocuments={documents.documents} backupWorkspace={workspace} readBackupActivityRaw={readBackupActivityRaw} onBackupExported={markBackupExported} onRestoreBackup={restoreBackup} /> : null}
      {shortcutsOpen ? <KeyboardShortcutsOverlay open={shortcutsOpen} onOpenChange={setShortcutsOpen} theme={themeName} /> : null}
      {newDraftOpen ? <NewDraftDialogComponent open={newDraftOpen} onOpenChange={setNewDraftOpen} onConfirm={startNewDocument} theme={themeName} /> : null}
      {clearDataOpen ? <ClearDataDialogComponent open={clearDataOpen} onOpenChange={setClearDataOpen} onConfirm={clearLocalData} returnFocusRef={settingsReturnFocus} theme={themeName} /> : null}
      {clearDocumentOpen ? <ClearDocumentDialog open={clearDocumentOpen} onOpenChange={changeClearDocumentOpen} onConfirm={confirmClearDocument} theme={themeName} /> : null}
      {findOpen ? <FindReplaceDialog open={findOpen} onOpenChange={changeFindOpen} theme={themeName} query={findQuery} onQueryChange={changeFindQuery} replacement={findReplacement} onReplacementChange={setFindReplacement} matchCase={Boolean(findOptions.matchCase)} wholeWord={Boolean(findOptions.wholeWord)} onOptionChange={changeFindOption} status={findStatus(findMatchesList, findIndex, findQuery, findHasMoreMatches)} hasMatches={findMatchesList.length > 0} onNext={() => stepFind("next")} onPrevious={() => stepFind("previous")} onReplace={replaceCurrentMatch} replaceAllCapped={findReplaceAllCapped} onReplaceAll={replaceEveryMatch} /> : null}
      {paletteOpen ? <CommandPalette open={paletteOpen} onOpenChange={changePaletteOpen} theme={themeName} commands={paletteCommands} onRun={runPaletteCommand} /> : null}
      {conflictOpen && visibleConflicts.length > 0 ? (
        <ConflictRecoveryDialog
          open={conflictOpen}
          onOpenChange={(open) => {
            if (!open) {
              setDismissedConflictKeys((keys) => [...new Set([...keys, ...visibleConflicts.map(conflictKey)])]);
            }
          }}
          records={visibleConflicts}
          record={visibleConflicts[0]}
          onRecover={recoverDocumentConflict}
          theme={themeName}
        />
      ) : null}
      <ToastProvider />
    </PageLayout>
  );
}
