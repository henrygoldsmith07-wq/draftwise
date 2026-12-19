"use client";

import { useCallback, useMemo } from "react";
import { Activity, ArrowRight, BarChart3, Check, Clock3, PenLine, Repeat, ShieldCheck, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Metric, ScoreRing } from "@/components/draftwise/EditorPrimitives";
import { buildActionableInsights, type InsightAction } from "@/lib/insight-actions";
import type { ScoreProgress } from "@/lib/insight-progress";
import type { WeekTotals } from "@/lib/writing-activity";
import type { AnalysisResult, PrioritisedIssue, ScoreDimension, SuggestionReport, SuggestionTier, StylePreferences, WritingGoals, WritingIssue } from "@/packages/types/src";

const SCORE_LABELS: Array<[ScoreDimension, string]> = [
  ["correctness", "Correctness"],
  ["clarity", "Clarity"],
  ["conciseness", "Conciseness"],
  ["readability", "Readability"],
  ["engagement", "Engagement"],
  ["consistency", "Consistency"],
  ["goalAlignment", "Goal alignment"],
];

interface InsightReason {
  label: string;
  detail: string;
  issues: WritingIssue[];
}

// Every score dimension must name the categories that move it, or findings fall
// through the cracks. "fluency" was missing here, which silently orphaned every
// whole-document structure note (repeated ideas, unsupported claims, stacked
// hedges, abrupt transitions) from the insights view even though the rules were
// finding them and the sidebar was showing them.
const DIMENSION_CATEGORIES: Record<ScoreDimension, string[]> = {
  correctness: ["spelling", "grammar", "punctuation", "capitalization"],
  clarity: ["clarity", "sentence structure", "passive voice", "fluency"],
  conciseness: ["conciseness", "repetition", "word choice"],
  readability: ["sentence structure", "readability"],
  engagement: ["repetition", "tone"],
  consistency: ["consistency", "spelling", "capitalization"],
  goalAlignment: ["formality", "tone", "fluency", "consistency"],
};

function reasonsFor(dimension: ScoreDimension, analysis: AnalysisResult, issues: WritingIssue[], goals?: WritingGoals): InsightReason[] {
  const categories = new Set(DIMENSION_CATEGORIES[dimension]);
  const matching = issues.filter((issue) => categories.has(issue.category));
  const reasons: InsightReason[] = [];
  const byRule = new Map<string, WritingIssue[]>();
  for (const issue of matching) {
    const bucket = byRule.get(issue.ruleId);
    if (bucket) bucket.push(issue);
    else byRule.set(issue.ruleId, [issue]);
  }
  for (const [ruleId, group] of byRule) {
    const label = group.length === 1 ? group[0].title : `${group.length} × ${group[0].title.toLowerCase()}`;
    reasons.push({ label, detail: `${group.length} passage${group.length === 1 ? "" : "s"} in the draft${ruleId === "structure-long-sentence" ? ` · longest sentence ${analysis.stats.longestSentence.slice(0, 40)}…` : ""}`, issues: group });
  }
  if (dimension === "clarity" && analysis.stats.longSentences > 0 && !matching.some((issue) => issue.ruleId === "structure-long-sentence")) {
    reasons.push({
      label: `${analysis.stats.longSentences} long sentence${analysis.stats.longSentences === 1 ? "" : "s"}`,
      detail: `Sentences over 32 words ask more of the reader. Average is ${analysis.stats.averageSentenceLength} words.`,
      issues: issues.filter((issue) => issue.ruleId === "structure-long-sentence"),
    });
  }
  if (dimension === "conciseness" && analysis.stats.fillerWords > 0 && !matching.some((issue) => issue.ruleId === "conciseness-filler")) {
    reasons.push({
      label: `${analysis.stats.fillerWords} filler word${analysis.stats.fillerWords === 1 ? "" : "s"}`,
      detail: analysis.stats.fillerWordFrequency.map((item) => `${item.value} ×${item.count}`).join(" · ") || "Filler words weaken emphasis when overused.",
      issues: issues.filter((issue) => issue.ruleId === "conciseness-filler"),
    });
  }
  if (dimension === "readability") {
    reasons.push({ label: `Average sentence length: ${analysis.stats.averageSentenceLength || 0} words`, detail: "Shorter sentences usually read faster without losing meaning.", issues: [] });
    // A reading-level goal is a preference, so its guidance carries no issue to
    // jump to. Show it first regardless: otherwise the average-length line would
    // win the issue-count sort and the chosen target would stay invisible.
    const targetSignal = goals?.readingLevel
      ? analysis.scores.breakdown.readability.signals.find((signal) => /target \(\d+-\d+\)/i.test(signal))
      : undefined;
    if (targetSignal) {
      reasons.push({
        label: targetSignal,
        detail: `${goals?.readingLevel} reading target · ${analysis.scores.breakdown.readability.summary}`,
        issues: [],
      });
    }
  }
  if (dimension === "goalAlignment") {
    reasons.push({ label: `${analysis.scores.breakdown.goalAlignment.signals.slice(0, 3).join(" · ") || "No goal signals yet"}`, detail: analysis.scores.breakdown.goalAlignment.summary, issues: [] });
  }
  const ranked = reasons.sort((left, right) => right.issues.length - left.issues.length).slice(0, 4);
  const target = ranked.find((reason) => /target \(\d+-\d+\)/i.test(reason.label));
  return target ? [target, ...ranked.filter((reason) => reason !== target)].slice(0, 4) : ranked;
}

function ScoreReasonRow({ reason, onJump }: {
  reason: InsightReason;
  onJump: (reason: InsightReason) => void;
}) {
  if (reason.issues.length === 0) {
    return <div className="score-reason score-reason-static">
      <span>{reason.label}</span>
      <small className="score-reason-detail">{reason.detail}</small>
    </div>;
  }
  return <button type="button" className="score-reason" onClick={() => onJump(reason)} title={reason.detail}>
    <span>{reason.label}</span>
    <em>Review {reason.issues.length} {reason.issues.length === 1 ? "issue" : "issues"} →</em>
  </button>;
}

function NextActionCard({ action, onJump }: {
  action: InsightAction;
  onJump: (issue: WritingIssue) => void;
}) {
  const target = action.target;
  const content = <>
    <div>
      <strong>{action.label}</strong>
      <span>{action.reason}</span>
      {target ? <em>Go to it <ArrowRight size={12} /></em> : null}
    </div>
    {action.affectedCount > 1 ? (
      <span className="insights-next-action-count">{action.affectedCount} findings</span>
    ) : null}
  </>;
  if (!target) {
    return <div className="insights-next-action insights-next-action-static">{content}</div>;
  }
  return <button type="button" className="insights-next-action" onClick={() => onJump(target)}>{content}</button>;
}

export function InsightsView({ analysis, goals, openIssues, tierCounts, progress, activity, style, displayed, report, onBack, onOpenSettings, onJumpToIssue }: {
  analysis: AnalysisResult;
  goals: WritingGoals;
  openIssues: WritingIssue[];
  tierCounts: Record<SuggestionTier, number>;
  progress: ScoreProgress[];
  /** Last-7-days writing activity, counted on this device. Null hides the panel. */
  activity?: WeekTotals | null;
  style?: StylePreferences;
  displayed?: PrioritisedIssue[];
  report?: SuggestionReport;
  onBack: () => void;
  onOpenSettings: () => void;
  onJumpToIssue: (issue: WritingIssue) => void;
}) {
  const jumpToReason = useCallback((reason: InsightReason) => {
    const first = reason.issues[0];
    if (first) onJumpToIssue(first);
  }, [onJumpToIssue]);

  // The next action and recurring patterns, derived entirely from the findings
  // in this draft. Nothing here is estimated, carried over from a previous
  // session, or asserted without a finding behind it.
  const actionable = useMemo(() => buildActionableInsights({
    analysis,
    issues: openIssues,
    displayed: displayed ?? [],
    report: report ?? {
      rawCount: openIssues.length,
      displayedCount: openIssues.length,
      suppressedCount: 0,
      groupedCount: 0,
      byTier: tierCounts,
      byCategory: {},
      suppressedByRule: [],
    },
    goals,
    style,
  }), [analysis, openIssues, displayed, report, goals, style, tierCounts]);

  const scoreMessage = analysis.scores.overall >= 90 ? "Polished draft" : analysis.scores.overall >= 75 ? "Strong foundation" : "A few useful changes";

  // The one thing worth doing next, and the patterns behind it. Rendered ahead of
  // the score bars because a score describes the draft and this is a decision.
  const actionablePanel = (actionable.nextAction || actionable.recurring.length) ? (
    <div className="insights-actions">
      <p className="eyebrow">What to do next</p>
      {actionable.nextAction ? <NextActionCard action={actionable.nextAction} onJump={onJumpToIssue} /> : null}
      {actionable.recurring.length ? (
        <div className="insights-recurring">
          <p className="eyebrow">Patterns in this draft</p>
          <ul>
            {actionable.recurring.map((pattern) => (
              <li key={pattern.family}>
                <button
                  type="button"
                  onClick={() => pattern.target && onJumpToIssue(pattern.target)}
                  disabled={!pattern.target}
                >
                  <Repeat size={13} aria-hidden="true" />
                  <span>{pattern.description}</span>
                  {pattern.repeatedlyDismissed ? <em>you often dismiss this</em> : null}
                </button>
              </li>
            ))}
          </ul>
          <small>Counted from the findings in this draft only. Dismissed suggestions are not counted as fixed.</small>
        </div>
      ) : null}
      {actionable.onlyStyleRemaining ? (
        <p className="insights-style-only"><Sparkles size={13} aria-hidden="true" /> Everything left is a matter of preference, not correctness. Nothing here is an error.</p>
      ) : null}
    </div>
  ) : null;
  return <section className="full-view"><div className="full-view-heading"><div><p className="eyebrow">Writing insights</p><h1>See what makes the draft work.</h1><p>Each score below lists what moved it and which passages to look at. Scores are explainable guides, not objective measurements.</p></div><Button onClick={onBack}><PenLine size={15} /> Back to draft</Button></div><div className="insights-grid"><div className="insights-score-panel"><div className="insights-score-heading"><div><span className="eyebrow">Overall guide</span><h2>{analysis.scores.overall}<small>/100</small></h2><p>{scoreMessage} · {tierCounts["fix-first"] + tierCounts.improve} change{tierCounts["fix-first"] + tierCounts.improve === 1 ? "" : "s"} worth making</p>{progress.length ? <div className="insight-progress"><strong>Since you opened this document</strong>{progress.slice(0, 3).map((item) => <div key={item.dimension} className="insight-progress-row"><span>{item.dimension === "goalAlignment" ? "Goal alignment" : item.dimension}</span><em className={item.change > 0 ? "progress-up" : "progress-down"}>{item.from} → {item.to}</em><small>{item.drivers.join(" · ") || (item.change > 0 ? "fewer findings overall" : "more findings overall")}</small></div>)}</div> : null}</div><ScoreRing score={analysis.scores.overall} /></div>{actionablePanel}<div className="score-bars">{SCORE_LABELS.map(([key, label]) => <div key={key}><div className="score-bar-row"><span>{label}</span><div role="progressbar" aria-label={`${label} score`} aria-valuenow={analysis.scores[key]} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${analysis.scores[key]}%` }} /></div><strong>{analysis.scores[key]}</strong></div><div className="score-reasons">{reasonsFor(key, analysis, openIssues, goals).map((reason) => <ScoreReasonRow key={reason.label} reason={reason} onJump={jumpToReason} />)}</div></div>)}</div></div>{activity ? (<div className="insights-activity-panel"><div className="panel-title"><span>Your week</span><Activity size={16} /></div><div className="activity-grid"><Metric label="Words written" value={activity.words.toLocaleString("en-GB")} note="last 7 days" color="mint" /><Metric label="Active days" value={String(activity.activeDays)} note="days with writing" color="violet" /><Metric label="Day streak" value={String(activity.streak)} note={activity.streak > 0 ? "keep it going" : "write two days running"} color="amber" /></div>{activity.words === 0 && activity.streak === 0 ? <p className="activity-empty">Nothing counted yet. Words you add are tallied here, on this device only — clearing local data resets it.</p> : <p className="activity-empty">Counted on this device only. Clearing local data resets it.</p>}</div>) : null}<div className="insights-stats-panel"><div className="panel-title"><span>Document stats</span><Clock3 size={16} /></div><div className="large-stat-grid"><Metric label="Words" value={analysis.stats.words.toLocaleString("en-GB")} note="in this draft" color="mint" /><Metric label="Sentences" value={analysis.stats.sentences.toLocaleString("en-GB")} note={`${analysis.stats.longSentences} long`} color="amber" /><Metric label="Read time" value={`${analysis.stats.readingTime} min`} note="at 200 wpm" color="violet" /><Metric label="Readability" value={Math.round(analysis.stats.readability || 0)} note="Flesch-style guide" color="blue" /></div><div className="insight-detail-grid"><div><strong>Average sentence</strong><span>{analysis.stats.averageSentenceLength || 0} words</span></div><div><strong>Vocabulary diversity</strong><span>{Math.round(analysis.stats.vocabularyDiversity * 100)}%</span></div><div><strong>Passive voice</strong><span>{analysis.stats.passiveVoicePercentage}% estimate</span></div><div><strong>Paragraphs</strong><span>{analysis.stats.paragraphs}</span></div></div></div><div className="insights-tone-panel"><div className="panel-title"><span>Tone & goals</span><Activity size={16} /></div><div className="tone-orbit"><div className="orbit-center"><span aria-hidden="true">✦</span><span>your voice</span></div>{analysis.tone.map((tone, index) => <span key={tone} className={`orbit-tag orbit-tag-${index}`}>{tone}</span>)}</div><p>Goal: <strong>{goals.intent}</strong> for a <strong>{goals.audience}</strong> reader in a <strong>{goals.tone}</strong> tone.</p></div><div className="insights-privacy-panel"><div className="panel-title"><span>Actionable patterns</span><BarChart3 size={16} /></div><div className="insight-list">{analysis.stats.repeatedWords.length ? <div><strong>Repeated words</strong><span>{analysis.stats.repeatedWords.map((item) => `${item.value} ×${item.count}`).join(" · ")}</span></div> : null}{analysis.stats.fillerWordFrequency.length ? <div><strong>Filler words</strong><span>{analysis.stats.fillerWordFrequency.map((item) => `${item.value} ×${item.count}`).join(" · ")}</span></div> : null}{analysis.stats.repeatedPhrases.length ? <div><strong>Repeated phrases</strong><span>{analysis.stats.repeatedPhrases.map((item) => `${item.value} ×${item.count}`).join(" · ")}</span></div> : null}{!analysis.stats.repeatedWords.length && !analysis.stats.fillerWordFrequency.length && !analysis.stats.repeatedPhrases.length ? <div><Check size={15} /><span>No repeated or filler patterns detected.</span></div> : null}</div><Button variant="outline" size="sm" onClick={onOpenSettings}><ShieldCheck size={14} /> Review controls</Button></div></div></section>;
}
