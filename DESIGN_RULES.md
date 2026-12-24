# Draftwise design rules

Draftwise follows Henry's 10 UI unslop rules (24 Dec 2026), taken from
@gkurttech's "How to unslop your UI, part 1 — 10 things that make an interface
look AI-generated, and how to fix each one":
https://x.com/gkurttech/status/2136014514784989589

Every UI round audits each screen against these rules and fixes violations in
the same PR. The audit table goes in the round report.

## The 10 rules

1. **No colored left borders.** No coloured accent bar on the left of a card,
   list row, callout or alert. Use spacing, weight, a neutral border or a plain
   background instead.
2. **Delete extra text.** Cut every word that does not help the user act or
   understand: helper sentences that repeat the label, eyebrows, subtitles
   under headings, "please note", filler. If a label says it, the paragraph
   under it is usually redundant.
3. **Never nest modals.** A dialog opened from inside a dialog is a slop tell.
   Use one layer: inline expansion, a popover, a separate page or a sheet.
4. **Write plain copy.** Short, concrete, human words. No jargon, no marketing
   voice ("seamlessly", "effortlessly", "unlock", "supercharge"), no
   exclamation marks. Say what the thing does and what happens next.
5. **Critique it, then delete more.** After the first pass, review the screen
   like a picky designer: name what is unnecessary and remove it. Repeat until
   nothing is left that does not earn its place.
6. **Badges are for exceptions.** Status pills, chips and badges only for the
   unusual state (e.g. "Delayed", "Fix first", "AI"), not for every row. Normal
   states are plain text; a badge on everything means nothing.
7. **No layout shift.** Reserve space for images, fonts, async data and
   banners (fixed aspect boxes, skeletons with the final size, `font-display`
   handling) so nothing jumps when content loads.
8. **Make the full row clickable.** A list row is one target — the whole row is
   the link or button (with hover/focus state), not a small "View" button
   repeated on the right.
9. **Study real apps.** Copy the patterns of real, well-made products in the
   niche — spacing, type scale, table density, empty states — instead of
   inventing a look.
10. **Use one skeleton.** One loading skeleton style across the app (same shape
    language, same shimmer or none, same radius), matching the real content's
    layout — not a different placeholder per screen.

## How Draftwise applies them

- **Borders:** cards, banners, notes and toasts use a neutral `1px solid
  var(--border)`; category colour is carried by the small dot on a suggestion
  card and by the icon in a toast, never by a left bar. The only left borders
  left in `app/globals.css` are neutral dividers between goal selects and the
  neutral quote bar on a suggestion's context excerpt.
- **Copy:** headings stand alone. No eyebrows, no subtitles under headings, no
  helper sentences that repeat a button label. Dialog descriptions exist only
  when they state a consequence the title does not (e.g. "This cannot be
  undone."). Status and error messages say what happened and what to do next.
- **Modals:** one dialog layer at a time. Destructive confirmations inside a
  dialog or a list are inline groups (`role="group"`) that focus Cancel, cancel
  on Escape and return focus to their trigger — never a second
  `role="alertdialog"` with `aria-modal`.
- **Badges:** a badge means an exception: `Fix first` on an urgent finding,
  `AI` on an AI-sourced suggestion, `new` on an unvisited rail section. The
  default state (local suggestion, open document, current version, tone) is
  plain text or a dot.
- **Loading:** one skeleton per screen, mirroring the real layout:
  `DocumentDashboardSkeleton` for the library and `EditorSkeleton` for the
  editor. The pre-hydration splash paints the dashboard heading in the same
  position (topbar height + full-view padding reserved in `.splash-view`) so
  the heading does not jump when the skeleton replaces it. No web fonts are
  loaded, so there is no font swap.
- **Rows:** a list row is one target. Dashboard cards use a full-card button
  with a separate action strip; version-history rows use a full-row button that
  toggles the preview; insights actions, score reasons, held-back findings and
  palette options are full-width buttons.
- **Tokens:** spacing, type scale and colour come from the CSS variables in
  `app/globals.css` (`--ink`, `--ink-soft`, `--border`, `--card`, `--mint`,
  `--primary`, `--radius`). Reuse them rather than adding one-off values.

## Reference apps studied (rule 9)

- **Linear** — dense list rows that are one click target, quiet neutral
  borders, colour only on state (https://linear.app).
- **Notion** — page title as the H1, no eyebrow above it, inline confirmations
  instead of stacked dialogs (https://www.notion.so).
- **Stripe Dashboard** — plain-language status and error copy, neutral cards
  with a single accent (https://dashboard.stripe.com).
- **Vercel** — one skeleton language per view, reserved layout space, no
  layout jump between loading and loaded (https://vercel.com).
- **Apple HIG** — destructive confirmations name the consequence and put the
  safe action first (https://developer.apple.com/design/human-interface-guidelines).
- **iA Writer / Bear** — writing surface first; chrome and helper text stay
  out of the draft's way (https://ia.net/writer, https://bear.app).

## Audit checklist for future rounds

For each screen (Documents, Editor, Insights, Version history, Extension,
Settings, every dialog):

- [ ] No coloured left border on any card, row, callout, banner or toast.
- [ ] No eyebrow, subtitle or helper paragraph that repeats a label.
- [ ] No dialog opened from inside another dialog; inline confirmations use
      `role="group"`, focus the safe action and cancel on Escape.
- [ ] Copy is plain: no marketing words, no exclamation marks.
- [ ] After the first pass, at least one more thing was deleted.
- [ ] Badges appear only for exceptions.
- [ ] Loading states reserve the final layout; no jump from splash to skeleton
      to content.
- [ ] Every list row is one click target with hover and focus states.
- [ ] Patterns match the reference apps above.
- [ ] One skeleton per screen, matching the real content layout.
