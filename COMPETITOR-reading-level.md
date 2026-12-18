# Competitor-sourced feature: reading-level target

Skill: copy-a-competitor-feature-into-the-repo (High effort). All work local and uncommitted.

## Sources opened
1. Hemingway Editor Help — "Highlighted issues in your writing": https://hemingwayapp.com/help/docs/highlighted-issues
   Observed: red/yellow highlights for sentences more complex than the target
   readability score; "Adjusting your target readability level" offers
   Accessible, Default and Technical targets (default grade 9).
2. ProWritingAid Help — "How to use the Readability Report": https://help.prowritingaid.com/article/41-how-to-use-the-readability-report
   Observed: the report gives readability grades and groups paragraphs as easy,
   slightly difficult or very difficult; guidance recommends a score range by
   audience ("aim for 70-80" for general readers, lower/higher for specialists).
3. Grammarly Support — "What are Goals?": https://support.grammarly.com/hc/en-us/articles/360054679292-What-are-Goals
   Observed: per-document audience selection tailors readability and clarity
   feedback; choosing an audience changes how demanding the feedback is.

Licensing: these are public vendor help/documentation pages, not source code
repositories. No code, copy, assets, screenshots or interface design were copied;
only the general behaviour (a writer-selectable reading target with guidance) is
adapted, expressed in this repo's own types, scoring and UI style.

## Gap and adaptation
Draftwise already reported a Flesch-style readability score and had audience /
intent / tone / document-type / length goals, but no reading target: the number
had no reader-oriented meaning. Added `readingLevel` ("accessible" | "default" |
"technical") to WritingGoals, validated on both workspace and document load,
with a "Reading" goal select in the editor. `scoreWriting` now adds a guidance
signal to the readability breakdown saying whether the draft is within, easier
than or harder than the chosen band. The score itself is unchanged: guidance is
information, never a correctness penalty, matching the repo's transparent-score
principle.

## Verification
- `tests/reading-level.test.mjs`: 4/4 (target guidance, easier/harder wording,
  normal `analyzeLocally` entry point, storage validation).
- Full unit suite and browser/build gates: recorded in the final report.

## Files changed for this feature
- packages/types/src/index.ts
- lib/workspace-storage.ts
- packages/grammar/src/scoring.ts
- components/draftwise/EditorWorkspace.tsx
- tests/reading-level.test.mjs
