"use client";

import type { CSSProperties, ReactNode } from "react";
import { useMemo } from "react";
import { ArrowDown, Check, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buildHighlightSegments } from "@/lib/highlight-segments";
import { buildExplanation, categoryColors } from "@/packages/grammar/src";
import type { PrioritisedIssue, StylePreferences, WritingGoals, WritingIssue } from "@/packages/types/src";

/**
 * Highlight segmentation lives in `@/lib/highlight-segments` (imported above).
 * The remote branch had an equivalent linear helper inline here; the shared
 * lib version is a strict superset — identical linear sweep but it also
 * accepts `activeIssueId` and exposes `isActive` — so we keep that one and
 * drop the local duplicate (same name would otherwise be a redeclaration).
 *
 * The mirror layer behind the transparent textarea: everything visible in the
 * editor that is not the text itself.
 *
 * Ranges are rendered by cutting the draft at every range boundary and styling
 * each run once. An earlier version walked the issue list and skipped any issue
 * that overlapped its predecessor, which was fine while issues were the only
 * ranges — but read-aloud highlights an arbitrary passage that usually overlaps
 * one. Cutting at boundaries lets a spoken passage and a finding share the same
 * characters: the run carries both, and each keeps its own colour.
 */
export function HighlightLayer({ text, issues, activeIssueId, spokenRange }: {
  text: string;
  issues: WritingIssue[];
  activeIssueId: string | null;
  /** Passage the speech engine is reading right now, in draft offsets. */
  spokenRange?: { start: number; end: number } | null;
}) {
  const nodes = useMemo<ReactNode[]>(() => {
    const segments = buildHighlightSegments(text, issues, spokenRange, activeIssueId);
    return segments.map(({ start, text: slice, issue, isSpoken, isActive }) => {
      if (issue) {
        return (
          <mark
            key={`issue-${start}`}
            className={`editor-highlight ${isActive ? "is-active" : ""} ${isSpoken ? "is-spoken" : ""}`}
            data-category={issue.category}
            style={{ "--issue-color": categoryColors[issue.category] } as CSSProperties}
          >
            {slice}
          </mark>
        );
      }
      if (isSpoken) {
        return <span key={`spoken-${start}`} className="editor-spoken">{slice}</span>;
      }
      return slice;
    });
  }, [activeIssueId, issues, spokenRange, text]);

  return <div aria-hidden="true" className="editor-highlights">{nodes}</div>;
}

export function Metric({ label, value, note, color = "mint" }: { label: string; value: number | string; note?: string; color?: "mint" | "amber" | "violet" | "blue" }) {
  return <div className="metric-card"><div className="metric-card-topline"><span>{label}</span><span className={`metric-dot metric-dot-${color}`} /></div><strong>{value}</strong>{note ? <small>{note}</small> : null}</div>;
}

export function ScoreRing({ score }: { score: number }) {
  const circumference = 2 * Math.PI * 44;
  const offset = circumference - (Math.max(0, Math.min(100, score)) / 100) * circumference;
  return <div className="score-ring" role="img" aria-label={`Overall writing score ${score} out of 100`}><svg viewBox="0 0 110 110" aria-hidden="true"><circle className="score-ring-track" cx="55" cy="55" r="44" /><circle className="score-ring-progress" cx="55" cy="55" r="44" strokeDasharray={circumference} strokeDashoffset={offset} /></svg><span><strong>{score}</strong><small>/100</small></span></div>;
}

export function GoalSelect({ label, value, options, onChange }: { label: string; value: string; options: Array<{ value: string; label: string }>; onChange: (value: string) => void }) {
  return <label className="goal-select"><span>{label}</span><select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>;
}

export interface SuggestionCardControls {
  onIgnoreRule?: () => void;
  onReduceRule?: () => void;
  onTurnOffRule?: () => void;
}

export interface SuggestionGroupActions {
  label: string;
  count: number;
  safeToApplyAll: boolean;
  onApplyAll: () => void;
  onDismissAll: () => void;
}

/**
 * Plain-language reading of the ranking signals a suggestion already carries.
 *
 * The decision was made from transparent inputs; this shows the writer the same
 * reasoning in words. It is how a suggestion becomes explainable without asking
 * a model to explain it, which keeps the behaviour identical with AI disabled.
 */
function rankingSummary(issue: PrioritisedIssue) {
  const parts: string[] = [];
  if (issue.confidence < 0.75) parts.push(`${Math.round(issue.confidence * 100)}% confident`);
  if (issue.reasonCodes.includes("register-dampened")) parts.push("less relevant to your audience");
  if (issue.impact >= 0.7) parts.push("high impact on the reader");
  else if (issue.impact < 0.35) parts.push("small effect on the reader");
  return parts;
}

function GroupApplyAction({ groupActions }: { groupActions: SuggestionGroupActions }) {
  if (!groupActions.safeToApplyAll) {
    return <div className="suggestion-group-review"><strong>Review one by one</strong><small>No single replacement is safe for every occurrence, so review each one.</small></div>;
  }
  return <button type="button" onClick={groupActions.onApplyAll} title={`Replace all ${groupActions.count} occurrences`}>Replace all {groupActions.count}</button>;
}

function SuggestionAcceptAction({ issue, onAccept }: {
  issue: PrioritisedIssue;
  onAccept: () => void;
}) {
  const canAccept = Boolean(issue.replacement && issue.replacement !== issue.original);
  if (!canAccept) {
    return <span className="suggestion-review-action">No automatic change; review the wording.</span>;
  }
  return <Button size="sm" onClick={onAccept}><Check size={14} aria-hidden="true" /> Accept</Button>;
}

export function SuggestionCard({ issue, active, onSelect, onAccept, onDismiss, onAddToDictionary, controls, groupActions, goals, style }: {
  issue: PrioritisedIssue;
  active: boolean;
  onSelect: () => void;
  onAccept: () => void;
  onDismiss: () => void;
  onAddToDictionary?: () => void;
  controls?: SuggestionCardControls;
  groupActions?: SuggestionGroupActions;
  goals?: WritingGoals;
  style?: StylePreferences;
}) {
  const color = categoryColors[issue.category];
  const isStylistic = issue.kind === "style";
  const tierLabel = issue.tier === "fix-first" ? "Fix first" : issue.tier === "improve" ? "Improve" : issue.tier === "optional" ? "Optional" : null;
  const explanation = buildExplanation(issue, goals, style);
  const ranking = rankingSummary(issue);
  return <article className={`suggestion-card ${active ? "is-active" : ""}`} style={{ "--suggestion-color": color } as CSSProperties}>
    <button className="suggestion-main" onClick={onSelect} type="button"><span className="suggestion-heading"><span className="suggestion-color-dot" /><span>{issue.title}</span>{tierLabel ? <Badge className={`tier-badge tier-badge-${issue.tier}`}>{tierLabel}</Badge> : null}{issue.source === "ai" ? <Badge className="ai-badge">AI</Badge> : <Badge className="local-badge">Local</Badge>}</span><span className="suggestion-category">{issue.category} · {issue.severity}{issue.kind ? ` · ${isStylistic ? "style preference" : issue.kind === "objective" ? "objective rule" : "clarity"}` : ""}{issue.groupedCount ? ` · ${issue.groupedCount + 1} similar` : ""}</span>{issue.context ? <span className="suggestion-context">{issue.context}</span> : null}<span className="suggestion-copy">{issue.explanation}</span>{explanation.relevance ? <span className="suggestion-relevance"><strong>Why here:</strong> {explanation.relevance}</span> : null}</button>
    <div className="suggestion-replacement"><span className="suggestion-original">{issue.original}</span>{issue.replacement && issue.replacement !== issue.original ? <><ArrowDown size={14} aria-hidden="true" /><span className="suggestion-new">{issue.replacement}</span></> : <span className="suggestion-review">Review wording</span>}</div>
    <p className="suggestion-action"><strong>Do this:</strong> {explanation.action}</p>
    {ranking.length ? <p className="suggestion-ranking">{ranking.join(" · ")}</p> : null}
    <div className="suggestion-actions"><SuggestionAcceptAction issue={issue} onAccept={onAccept} /><Button size="sm" variant="ghost" onClick={onDismiss}><X size={14} aria-hidden="true" /> Ignore this</Button>{onAddToDictionary && issue.category === "spelling" ? <Button size="sm" variant="ghost" onClick={onAddToDictionary}>Add word</Button> : null}</div>
    {groupActions && groupActions.count > 1 ? <div className="suggestion-group-actions"><span>{groupActions.label}</span><GroupApplyAction groupActions={groupActions} /><button type="button" onClick={groupActions.onDismissAll}>Dismiss all {groupActions.count}</button></div> : null}
    {controls ? <div className="suggestion-controls"><span>Suggestion type</span><button type="button" onClick={controls.onReduceRule}>Show fewer</button><button type="button" onClick={controls.onTurnOffRule}>Turn off</button></div> : null}
  </article>;
}
