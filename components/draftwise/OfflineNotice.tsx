"use client";

import { CloudOff } from "lucide-react";

/**
 * The offline notice.
 *
 * Draftwise's checks run in the browser, so losing the network costs the
 * writer nothing that matters: the rules, the scores, the outline and the
 * local rewrite previews all keep working. Only a provider call needs a
 * connection. This says exactly that, instead of leaving a writer to wonder
 * why the AI button went quiet.
 *
 * The live region stays mounted even when empty, matching the toast region:
 * a screen reader only reliably announces text inserted into a region that
 * already exists. The visible banner is aria-hidden because the live region
 * already speaks the same message.
 */
const OFFLINE_MESSAGE =
  "You are offline. Draftwise keeps checking your draft locally — only AI suggestions need a connection.";

export function OfflineNotice({ online }: { online: boolean }) {
  return (
    <>
      <span className="sr-only" role="status" aria-live="polite">
        {online ? "" : OFFLINE_MESSAGE}
      </span>
      {!online ? (
        <div className="offline-notice" aria-hidden="true">
          <CloudOff size={15} aria-hidden="true" />
          <span>{OFFLINE_MESSAGE}</span>
        </div>
      ) : null}
    </>
  );
}
