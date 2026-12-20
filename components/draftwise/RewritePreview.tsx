"use client";

import { useEffect, useRef } from "react";
import { ArrowDown, Check, Copy, Lightbulb, RotateCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { RewritePreviewState } from "@/hooks/useRewrite";
import { canApplyRewritePreview, canCopyRewritePreview, canRetryRewritePreview } from "@/lib/rewrite-retry";

function diffParts(original: string, replacement: string) {
  let prefix = 0;
  while (prefix < original.length && prefix < replacement.length && original[prefix] === replacement[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < original.length - prefix && suffix < replacement.length - prefix && original[original.length - suffix - 1] === replacement[replacement.length - suffix - 1]) suffix += 1;
  return {
    prefix: original.slice(0, prefix),
    removed: original.slice(prefix, original.length - suffix),
    added: replacement.slice(prefix, replacement.length - suffix),
    suffix: original.slice(original.length - suffix),
  };
}

function diffPreview(original: string, replacement: string, side: "original" | "replacement") {
  const parts = diffParts(original, replacement);
  return <>{parts.prefix}{side === "original" ? parts.removed ? <del className="rewrite-removed">{parts.removed}</del> : null : parts.added ? <ins className="rewrite-added">{parts.added}</ins> : null}{parts.suffix}</>;
}

export function RewritePreview({ preview, onReplace, onInsert, onCopy, onRetry, onCancel, onSelectAlternative, onEditReplacement, onResetReplacement }: { preview: RewritePreviewState; onReplace: () => void; onInsert: () => void; onCopy: () => void; onRetry: () => void; onCancel: () => void; onSelectAlternative: (index: number) => void; onEditReplacement: (value: string) => void; onResetReplacement: () => void }) {
  const canApply = canApplyRewritePreview(preview);
  // Copy stays enabled on a stale preview so hand-edited wording can be rescued.
  const canCopy = canCopyRewritePreview(preview);
  const canRetry = canRetryRewritePreview(preview);
  const edited = preview.suggested !== undefined && preview.replacement !== preview.suggested;
  const statusMessage = preview.loading
    ? "Drafting a rewrite preview…"
    : preview.failed || preview.staleMessage
      ? ""
      : preview.explanation
        ? preview.explanation
        : "Rewrite preview ready. Review the wording before applying it.";
  const statusRegionRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const region = statusRegionRef.current;
    if (!region) return;
    // Commit the region empty first, then change its text. The equality guard
    // avoids a duplicate mutation when React replays effects in development.
    if (region.textContent !== statusMessage) region.textContent = statusMessage;
  }, [statusMessage]);
  return <section className="rewrite-preview" aria-label="Rewrite preview"><p ref={statusRegionRef} className="sr-only" role="status" aria-live="polite" aria-atomic="true" /><div className="rewrite-preview-header"><span><span aria-hidden="true">✦</span> {preview.label} <small>{preview.failed ? "rewrite failed" : preview.staleMessage ? "draft changed — apply paused" : preview.source === "ai" ? "AI preview" : "local preview"}</small></span><button onClick={onCancel} aria-label="Close rewrite preview" type="button"><X size={15} /></button></div>{preview.loading ? <div className="rewrite-loading"><span className="loading-pulse" /> Drafting a preview…</div> : preview.failed ? <><p className="rewrite-explanation" role="alert"><Lightbulb size={14} /> {preview.explanation || "Rewrite failed. Nothing was changed."}</p><div className="rewrite-actions"><Button size="sm" variant="outline" onClick={onRetry} disabled={!canRetry}><RotateCw size={14} /> Retry</Button><Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button></div></> : <><div className="rewrite-columns"><div><small>Original — removed text marked</small><p>{diffPreview(preview.original, preview.replacement, "original")}</p></div><ArrowDown className="rewrite-arrow" size={16} /><div><small>Suggested — added text marked</small><p className="rewrite-suggested">{diffPreview(preview.original, preview.replacement, "replacement")}</p></div></div>{preview.alternatives?.length ? <div className="rewrite-alternatives"><small>Other alternatives — choose one before applying</small><div>{preview.alternatives.map((alternative, index) => <button key={`${alternative}-${index}`} type="button" aria-pressed={preview.replacement === alternative} onClick={() => onSelectAlternative(index)}>{alternative}</button>)}</div></div> : null}<div className="rewrite-edit"><label htmlFor="rewrite-replacement"><small>Adjust before applying — this stays your wording, not ours</small></label><textarea id="rewrite-replacement" value={preview.replacement} onChange={(event) => onEditReplacement(event.target.value)} rows={3} spellCheck="true" data-review-guard />{edited ? <div className="rewrite-edit-bar"><span>Edited by you</span><button type="button" onClick={onResetReplacement}><RotateCw size={12} /> Back to suggestion</button></div> : null}</div>{preview.explanation ? <p className="rewrite-explanation"><Lightbulb size={14} /> {preview.explanation}</p> : null}{preview.staleMessage ? <p className="rewrite-explanation" role="alert"><Lightbulb size={14} /> {preview.staleMessage}</p> : null}<div className="rewrite-actions"><Button size="sm" onClick={onReplace} disabled={!canApply}><Check size={14} /> Replace</Button><Button size="sm" variant="outline" onClick={onInsert} disabled={!canApply}><ArrowDown size={14} /> Insert</Button><Button size="sm" variant="ghost" onClick={onCopy} disabled={!canCopy}><Copy size={14} /> Copy</Button><Button size="sm" variant="ghost" onClick={onRetry} disabled={!canRetry}><RotateCw size={14} /> Retry</Button><Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button></div></>}</section>;
}
