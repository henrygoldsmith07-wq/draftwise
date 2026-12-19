"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Code2, Copy, Laptop, Puzzle, Settings2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { copyTextToClipboard, type ClipboardCopyResult } from "@/lib/clipboard";

/**
 * Where the unpacked extension lives, relative to the project root.
 *
 * The button copies the bare string "extension/". Its result stays visible so
 * a browser that refuses clipboard access still leaves a manual next step.
 */
const INSTALL_FOLDER = "extension/";

type CopyState = "idle" | "copying" | ClipboardCopyResult;

export function ExtensionGuide({ onOpenSettings }: { onOpenSettings: () => void }) {
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const pendingRef = useRef(false);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
  }, []);

  const copyFailed = copyState === "unavailable" || copyState === "rejected";
  const copyMessage = copyState === "copying"
    ? "Copying the install folder…"
    : copyState === "copied"
      ? `Copied ${INSTALL_FOLDER}`
      : copyState === "unavailable"
        ? `Clipboard copying is unavailable here. Select ${INSTALL_FOLDER} in the install step below and copy it manually.`
        : copyState === "rejected"
          ? `Your browser blocked the copy. Select ${INSTALL_FOLDER} in the install step below and copy it manually.`
          : "";

  const copyFolder = async () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    setCopyState("copying");
    try {
      const result = await copyTextToClipboard(INSTALL_FOLDER, navigator.clipboard);
      setCopyState(result);
      if (result === "copied") {
        resetTimerRef.current = window.setTimeout(() => {
          setCopyState("idle");
          resetTimerRef.current = null;
        }, 2_000);
      }
    } catch {
      setCopyState("rejected");
    } finally {
      pendingRef.current = false;
    }
  };
  return (
    <section className="full-view extension-view">
      <div className="extension-hero">
        <div className="extension-hero-copy">
          <div className="extension-icon"><Puzzle size={24} /></div>
          <p className="eyebrow">Draftwise extension</p>
          <h1>Helpful, wherever you write.</h1>
          <p>Bring the same local rules to textareas, inputs, and contenteditable fields across the web. The service worker keeps optional AI requests away from page-facing code.</p>
          <div className="extension-hero-actions">
            <Button onClick={copyFolder} disabled={copyState === "copying"} aria-describedby="extension-copy-status">
              {copyState === "copied" ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
              {copyState === "copying" ? "Copying…" : copyState === "copied" ? "Folder path copied" : "Copy install folder"}
            </Button>
            <Button variant="outline" onClick={onOpenSettings}><Settings2 size={15} /> Extension settings</Button>
          </div>
          {/* Keep the outcome mounted so waiting, success and recovery text are
              announced without moving focus away from the install action. */}
          <p
            id="extension-copy-status"
            className={`extension-copy-status${copyFailed ? " is-error" : ""}`}
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {copyMessage}
          </p>
        </div>
        {/* Decorative: a picture of the panel, not the panel. It is hidden from
            assistive technology because it previously exposed a non-functional
            "Accept" button that a screen reader could focus and activate. */}
        <div className="extension-preview" aria-hidden="true">
          <div className="fake-browser-bar"><span /><span /><span /><strong>docs.example.com</strong></div>
          <div className="fake-page">
            <div className="fake-page-copy"><span className="fake-line wide" /><span className="fake-line" /><span className="fake-line short" /><span className="fake-underline">The draft is ready to review.</span></div>
            <div className="fake-assistant">
              <div className="fake-assistant-header"><span className="mini-mark" /> <strong>draftwise</strong><span className="fake-close">×</span></div>
              <p>One spelling suggestion</p>
              <div className="fake-fix"><span>recieve</span><span aria-hidden="true">→</span><strong>receive</strong></div>
              <span className="fake-accept">Accept</span>
            </div>
          </div>
        </div>
      </div>
      <div className="extension-grid">
        <div className="extension-card">
          <div className="extension-card-icon"><Laptop size={18} /></div>
          <h2>Install with least privilege</h2>
          <p>Open <code>chrome://extensions</code>, turn on Developer mode, choose “Load unpacked”, select the <code>extension</code> folder, and grant access only to sites you choose.</p>
          <span className="extension-card-note"><Check size={13} /> Optional host permissions</span>
        </div>
        <div className="extension-card">
          <div className="extension-card-icon"><ShieldCheck size={18} /></div>
          <h2>Private by design</h2>
          <p>Sensitive fields are skipped. Local analysis runs in the page; optional AI runs in the Manifest V3 service worker. API keys never enter page scripts.</p>
          <span className="extension-card-note"><Check size={13} /> No page analytics</span>
        </div>
        <div className="extension-card">
          <div className="extension-card-icon"><Code2 size={18} /></div>
          <h2>One shared engine</h2>
          <p>The extension bundle is built from the same grammar and provider packages as the web editor, so rule IDs and behavior stay aligned.</p>
          <span className="extension-card-note"><Check size={13} /> Build-time shared packages</span>
        </div>
      </div>
    </section>
  );
}
