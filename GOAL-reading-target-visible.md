# Goal: make the selected reading target visible where scores are reviewed

Routine daily improvement, 26 Nov 2026. Skill: goal-driven-repo-improvement.
Comparable-product source (idea only): Hemingway Editor help,
https://hemingwayapp.com/help/docs/readability — an adjustable target reading
level is shown in the editor alongside readability highlights, so the writer
knows whether the text meets the chosen level.

## Evidence of the gap
`scoreWriting` added a reading-level guidance signal, but `InsightsView`'s
`reasonsFor` only built a readability reason from average sentence length; the
selected target never appeared in the UI. A goal the writer set was invisible
where they review scores.

## Success criteria and checks
1. With a target set, the Insights readability reasons include the exact
   target guidance, placed first despite carrying no jumpable issue.
2. With no target, no reading-target claim is shown.
3. Verified through the app UI with a synthetic dense draft: e2e spec.
4. Repo gates stay green; all earlier uncommitted work preserved.

## Progress
- [x] reasonsFor accepts optional goals and prepends the target signal.
- [x] e2e/reading-level.spec.mjs written (positive and negative UI checks).
- [x] e2e/reading-level.spec.mjs passes 1/1: with an accessible target and a
      dense synthetic draft, the Insights readability reason shows "easier than
      your accessible target (70-100)"; with the target cleared, no target claim
      appears. First run exposed a wording mismatch ("accessible target" vs
      "accessible reading target") in both the detector and the assertion; fixed.
- [ ] Final gates (type-check, lint, unit, build) and Notion note in progress.
