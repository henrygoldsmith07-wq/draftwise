import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const editorUrl = new URL("../components/draftwise/EditorWorkspace.tsx", import.meta.url);
const cssUrl = new URL("../app/globals.css", import.meta.url);

test("toolbar and status controls expose their state to assistive technology", async () => {
  const editor = await readFile(editorUrl, "utf8");

  // Focus mode is a toggle. Without aria-pressed a screen reader announces the
  // button's label but not whether it is on, and the label flips between
  // "Check as I write" and "Exit focus" without the state ever being stated.
  assert.match(editor, /onToggleFocusMode[^>]*aria-pressed=\{props\.focusMode\}/u);

  // The panel collapse is a disclosure. It used to be labelled "Collapse
  // suggestions" even while collapsed, so there was no way to reopen it by name.
  // Asserted order-independently: the point is that both attributes are present
  // on the same element, not which one JSX happens to list first.
  const collapse = editor.match(/<Button[^>]*onToggleSuggestions[^>]*>/u);
  assert.ok(collapse, "panel toggle should exist");
  assert.match(collapse[0], /aria-label=\{props\.suggestionsOpen \? "Collapse suggestions" : "Show suggestions"\}/u);
  assert.match(collapse[0], /aria-expanded=\{props\.suggestionsOpen\}/u);

  // The collapsed rail renders a *separate* button with the same job, and it
  // shipped with neither an accessible label nor a state. Playwright caught this
  // in the browser: the control resolved by role but reported aria-expanded as
  // null, so a screen reader had nothing to announce when reopening the panel.
  const collapsedRail = editor.match(/<aside className="suggestions-collapsed">[\s\S]*?<\/aside>/u);
  assert.ok(collapsedRail, "collapsed rail should exist");
  assert.match(collapsedRail[0], /aria-label="Show suggestions"/u);
  assert.match(collapsedRail[0], /aria-expanded=\{false\}/u);
  // Decorative icons must not be announced. A bare <Check size={11} /> has no
  // accessible name but is still in the tree, so a reader heard a stray node
  // before the actual status text.
  assert.match(editor, /<span className="status-check" aria-hidden="true">/u);
  assert.match(editor, /<span className="status-spinner" aria-hidden="true" \/>/u);
});

test("mobile layout hides labels visually without removing them from the a11y tree", async () => {
  const css = await readFile(cssUrl, "utf8");

  // font-size: 0 is not a hiding technique: most screen readers drop text set to
  // zero size, so the analysis status and the focus-mode label became completely
  // silent on mobile — not just invisible. A real visually-hidden utility keeps
  // them in the tree while clipping them out of view.
  const mobileBlock = css.slice(css.indexOf("@media (max-width: 640px)"));
  assert.doesNotMatch(mobileBlock, /\.toolbar-text \{ font-size: 0; \}$/u,
    "a bare font-size:0 hide drops the label from assistive technology");

  assert.match(css, /\.sr-only \{/u);
  assert.match(css, /clip-path: inset\(50%\)/u);
  // Inside a zero-sized container the absolute .sr-only utility collapses, so
  // these spans are reverted to static and clipped by the container. Both
  // hardening fixes survive the merge: the revert rule keeps the sr-only
  // labels readable to screen readers (they are real sr-only spans now), and
  // the analysis status keeps its own small font size so the
  // "Analysing / ready" feedback stays visible.
  assert.match(css, /\.toolbar-text \.sr-only, \.analysis-status \.sr-only \{ position: static; font-size: 11px; \}/u);
  assert.match(mobileBlock, /\.analysis-status \{ font-size: 10px; \}/u);
});

test("motion respects prefers-reduced-motion", async () => {
  const css = await readFile(cssUrl, "utf8");

  // The status spinner and rewrite pulse run an infinite animation. There was no
  // reduced-motion guard anywhere in the stylesheet, so a user who has asked
  // their OS to reduce motion still got continuous animation.
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/u);
  assert.match(css, /\.loading-pulse, \.status-spinner \{ animation: none;/u);
});

test("offline status, backup reminder and backup stamping reach the UI", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  // These were computed but never rendered, so the offline explanation and
  // the only nudge protecting local-only drafts never reached any writer.
  assert.match(page, /<OfflineNotice online=\{online\} \/>/u);
  assert.match(page, /<div className="backup-banner" role="status">/u);
  assert.match(page, /onClick=\{exportBackupFromReminder\}/u);
  assert.match(page, /onClick=\{snoozeBackupReminder\}/u);
  assert.match(page, /onBackupExported=\{markBackupExported\}/u);
});

test("a new draft uses the title typed in the dialog", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  const dialog = await readFile(
    new URL("../components/draftwise/dialogs/NewDraftDialog.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(page, /function NewDraftDialog\(/u, "the duplicate local dialog is dead code");
  assert.match(page, /createNew\(requestedTitle \|\| "Untitled draft"/u);
  assert.match(page, /typeof title === "string" \? title\.trim\(\) : ""/u);
  assert.match(dialog, /onConfirm: \(title\?: string\) => void/u);
  assert.match(dialog, /onConfirm\(title\);/u);
  assert.match(dialog, /<label htmlFor="draft-title"/u);
});

test("the toast live region exists before it receives a message", async () => {
  const toast = await readFile(
    new URL("../components/draftwise/utilities/Toast.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(toast, /if \(toasts\.length === 0\) return null/u,
    "mounting the region with its first message makes announcements missable");
  assert.match(toast, /aria-live="polite" aria-label="Notifications"/u);
});

test("the shortcut help lists only keys the app implements", async () => {
  const overlay = await readFile(
    new URL("../components/draftwise/dialogs/KeyboardShortcutsOverlay.tsx", import.meta.url), "utf8");
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");

  for (const unimplemented of ["Ctrl + N", "Ctrl + O", "Ctrl + D", '["Documents view"', '["Toggle suggestions"']) {
    assert.doesNotMatch(overlay, new RegExp(unimplemented.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "u"),
      `${unimplemented} has no handler`);
  }
  assert.match(overlay, /Dismiss suggestion", "⌘ \+ Backspace/u);
  assert.doesNotMatch(page, /function ShortcutDialog/u, "the duplicate shortcut list is dead code");
});

test("changing views moves focus and announces the destination", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  // The effect is the single place every setView flows through, so all
  // navigation paths get focus management without editing each call site.
  assert.match(page, /useEffect\(\(\) => \{[\s\S]{0,700}document\.getElementById\("main-content"\)\?\.focus\(\{ preventScroll: true \}\)/u);
  assert.match(page, /viewStatusRef\.current\.textContent = `\$\{label\} view\.`/u);
  assert.match(page, /<div ref=\{viewStatusRef\} className="sr-only" role="status" aria-live="polite" \/>/u);
});

test("each status message has exactly one live region", async () => {
  const editor = await readFile(
    new URL("../components/draftwise/EditorWorkspace.tsx", import.meta.url), "utf8");
  const topBar = await readFile(
    new URL("../components/draftwise/topbar/TopBar.tsx", import.meta.url), "utf8");

  // Duplicated polite regions made every review step and analysis update be
  // announced twice by screen readers.
  assert.doesNotMatch(editor, /reviewAnnouncement: string;/u);
  assert.doesNotMatch(editor, /<p className="sr-only" role="status"/u);
  // Review announcements have a single owner: page.tsx's LiveRegionAnnouncer.
  // A second polite region in the editor made screen readers read every review
  // step twice, so the editor must own none and page.tsx must own exactly one.
  assert.doesNotMatch(editor, /role="status" aria-live="polite"/u);
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.equal((page.match(/<LiveRegionAnnouncer /gu) ?? []).length, 1,
    "page.tsx should own exactly one review live region");
  assert.match(editor, /<span aria-hidden="true"><Zap size=\{14\} \/> \{props\.analysisStatusLabel\}<\/span>/u);
  // The save-failure region stays single, mounted, and text-only; the document
  // store's own failure and the memory-only storage warning join saveError in
  // the same region, each announced once per episode.
  assert.match(topBar, /className="sr-only" role="status" aria-live="polite">\{\[saveError, documentSaveFailure, memoryOnlyWarning\]\.filter\(Boolean\)\.join\(" "\)\}/u);

  // Analysis and import errors were inserted into the DOM already carrying
  // their message, which screen readers commonly miss. Their live regions
  // must be mounted from the start and contain text only — no recovery button.
  assert.match(editor, /<p className="sr-only" role="alert">\{props\.analysisError \?/u);
  assert.doesNotMatch(editor, /className="analysis-error"[^>]*role=/u);
  const dashboard = await readFile(
    new URL("../components/draftwise/DocumentDashboard.tsx", import.meta.url), "utf8");
  assert.match(dashboard, /<p className="sr-only" role="alert">\{importError \?\? ""\}<\/p>/u);
  assert.doesNotMatch(dashboard, /className="import-error"[^>]*role=/u);
});

test("skip link is hidden until focused and all motion respects the OS setting", async () => {
  const css = await readFile(cssUrl, "utf8");
  assert.match(css, /\.skip-link \{[^}]*clip-path: inset\(50%\)/u);
  assert.match(css, /\.skip-link:focus \{ position: fixed; top: 10px; left: 10px;/u);
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reduced, /\.toast, \[class\*="animate-"\], button, \.app-shell/u);
  assert.match(reduced, /button:hover \{ transform: none; \}/u);
});

test("decorative and named graphics use valid semantics", async () => {
  const primitives = await readFile(
    new URL("../components/draftwise/EditorPrimitives.tsx", import.meta.url), "utf8");
  const editor = await readFile(
    new URL("../components/draftwise/EditorWorkspace.tsx", import.meta.url), "utf8");
  const topBar = await readFile(
    new URL("../components/draftwise/topbar/TopBar.tsx", import.meta.url), "utf8");
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");

  assert.match(primitives, /className="score-ring" role="img" aria-label=/u);
  assert.match(editor, /editor-jump[\s\S]{0,120}<span aria-hidden="true">↓<\/span>/u);
  assert.match(topBar, /<FileText size=\{15\} aria-hidden="true" \/>/u);
  assert.match(page, /shortcutsKeyAllowed\(event, \{ dialogOpen, rewritePreviewOpen: Boolean\(rewritePreview\) \}\)/u);
});

test("rail 'new' badges clear once their views have been visited", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  const rail = await readFile(
    new URL("../components/draftwise/navigation/RailNavigation.tsx", import.meta.url), "utf8");

  // These flags were computed but never passed, so the badge and its
  // accessible name stayed "new" forever, including on later visits.
  assert.match(page, /showInsightsNew=\{showInsightsNew\}/u);
  assert.match(page, /showExtensionNew=\{showExtensionNew\}/u);
  assert.match(page, /if \(next === "insights"\) openInsights\(\)/u);
  assert.match(rail, /aria-label=\{showInsightsNew \? "Insights new" : "Insights"\}/u);
  assert.match(rail, /aria-label=\{showExtensionNew \? "Extension new" : "Extension"\}/u);
});

test("the theme has a reachable control and reaches portaled dialogs", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  const topBar = await readFile(
    new URL("../components/draftwise/topbar/TopBar.tsx", import.meta.url), "utf8");
  const layout = await readFile(
    new URL("../components/draftwise/PageLayout.tsx", import.meta.url), "utf8");
  const css = await readFile(cssUrl, "utf8");

  assert.match(topBar, /<ThemeToggle darkMode=\{darkMode\} onThemeChange=\{onThemeChange\} \/>/u);
  assert.match(page, /darkMode=\{darkMode\}/u);
  assert.match(page, /onThemeChange=\{\(dark\) => updateWorkspace\(\{ theme: dark \? "dark" : "light" \}\)\}/u);
  assert.match(layout, /document\.documentElement\.dataset\.theme = theme/u);
  assert.match(css, /html\[data-theme="dark"\] \[data-slot="dialog-content"\]/u);
});

test("the export menu opens by keyboard, not only by hover", async () => {
  const dashboard = await readFile(
    new URL("../components/draftwise/DocumentDashboard.tsx", import.meta.url), "utf8");
  const css = await readFile(cssUrl, "utf8");

  // The menu was display:none until :hover, and its trigger had no click or key
  // handler. A keyboard user could focus the button but could never reach the
  // three export formats, so a core journey was mouse-only.
  const trigger = dashboard.match(
    /<Button\b[^<]*aria-label=\{`Export \$\{document\.title\}`\}[\s\S]*?<\/Button>/u);
  assert.ok(trigger, "export trigger should exist");
  assert.match(trigger[0], /aria-haspopup="menu"/u);
  assert.match(trigger[0], /aria-expanded=\{openExportId === document\.id\}/u);
  assert.match(trigger[0], /setOpenExportId\(\(current\) => current === document\.id \? null : document\.id\)/u,
    "pointer activation still toggles the menu");
  assert.match(trigger[0], /event\.key === "ArrowDown"/u);

  const container = dashboard.match(/<div\s+className=\{`export-dropdown[\s\S]*?event\.key === "Escape"/u);
  assert.ok(container, "the dropdown should close on Escape");
  assert.match(css, /\.export-dropdown\.open \.dropdown-menu/u,
    "the click/keyboard-opened menu must be visible, not just the hovered one");
});

test("the export menu follows the menu-button keyboard and labelling pattern", async () => {
  const dashboard = await readFile(
    new URL("../components/draftwise/DocumentDashboard.tsx", import.meta.url), "utf8");

  // W3C APG menu-button pattern: keyboard activation opens onto the first item,
  // arrows move within the menu, Tab leaves it, and the menu has an accessible
  // name. The previous code opened on ArrowDown only, left every item in the
  // Tab order, and could close on selection while focus was on a hidden item.
  const trigger = dashboard.match(
    /<Button\b[^<]*aria-label=\{`Export \$\{document\.title\}`\}[\s\S]*?<\/Button>/u);
  assert.ok(trigger, "export trigger should exist");
  assert.match(trigger[0], /id=\{`export-trigger-\$\{document\.id\}`\}/u);
  assert.match(trigger[0], /event\.detail === 0/u,
    "keyboard-generated clicks should move focus into the menu");
  assert.match(trigger[0], /event\.key === "ArrowUp"/u);
  assert.match(dashboard, /aria-labelledby=\{`export-trigger-\$\{document\.id\}`\}/u);
  assert.equal((dashboard.match(/tabIndex=\{-1\}/gu) ?? []).length, 3,
    "menu items use arrow-key focus, not three separate Tab stops");
  assert.match(dashboard, /event\.key === "Tab"/u);
  assert.match(dashboard, /menuFocusIndex\(event\.key, currentIndex, items\.length\)/u);
  assert.equal((dashboard.match(/selectExport\(document\.id,/gu) ?? []).length, 3);
  assert.match(dashboard, /trigger\?\.focus\(\)/u,
    "choosing an export returns focus to its trigger");
});

test("rewrite alternatives expose and show the active choice", async () => {
  const preview = await readFile(
    new URL("../components/draftwise/RewritePreview.tsx", import.meta.url), "utf8");
  const css = await readFile(cssUrl, "utf8");
  const alternatives = preview.match(/preview\.alternatives\.map\([\s\S]*?<\/button>/u);
  assert.ok(alternatives, "rewrite alternatives should render as buttons");
  const pressed = alternatives[0].match(/aria-pressed=\{([^}]+)\}/u);
  assert.ok(pressed, "each alternative should expose its pressed state");
  const isPressed = new Function("preview", "alternative", `return (${pressed[1]});`);
  assert.equal(isPressed({ replacement: "Use this wording." }, "Use this wording."), true);
  assert.equal(isPressed({ replacement: "Writer's edit." }, "Use this wording."), false,
    "a hand edit must not leave the old alternative marked as selected");
  assert.match(css, /\.rewrite-alternatives button\[aria-pressed="true"\]/u,
    "the active alternative should also have a visible selected style");
});

test("the section rail exposes the current view to assistive technology", async () => {
  const rail = await readFile(
    new URL("../components/draftwise/navigation/RailNavigation.tsx", import.meta.url), "utf8");
  const bindings = [...rail.matchAll(
    /aria-current=\{currentView === "(home|write|insights|extension)" \? "page" : undefined\}/gu,
  )];
  assert.deepEqual(bindings.map((match) => match[1]).sort(),
    ["extension", "home", "insights", "write"],
    "each section button should expose its own current-view binding");

  for (const match of bindings) {
    const currentView = match[1];
    const expression = match[0].slice(match[0].indexOf("{") + 1, -1);
    const valueFor = new Function("currentView", `return (${expression});`);
    assert.equal(valueFor(currentView), "page");
    assert.equal(valueFor("history"), undefined,
      "a view without a rail button must not mark another section current");
  }
});
