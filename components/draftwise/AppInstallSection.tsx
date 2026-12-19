"use client";

import { useState, useSyncExternalStore } from "react";
import { Check, Download, HardDriveDownload, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { InstallState } from "@/hooks/useInstallPrompt";
import {
  describeOfflineReadiness,
  getServiceWorkerServerState,
  getServiceWorkerState,
  subscribeServiceWorker,
} from "@/lib/service-worker";

/**
 * The app's own install and offline status.
 *
 * Everything else in the settings describes what Draftwise will do with a
 * draft. This describes what the app itself can do: whether it can be
 * installed, and whether it opens with no network.
 *
 * It is here rather than in a banner because it is a fact, not an alarm.
 * A writer who installs Draftwise and later opens it on a train should not
 * have to wonder whether the app worked — and a writer who has not installed
 * it should at least be able to find out that they can.
 */
export function AppInstallSection({ installPrompt }: { installPrompt: InstallState }) {
  const workerState = useSyncExternalStore(
    subscribeServiceWorker,
    getServiceWorkerState,
    getServiceWorkerServerState,
  );
  const { canInstall, installed, installing, install } = installPrompt;
  const [message, setMessage] = useState<string | null>(null);

  const readiness = describeOfflineReadiness(workerState, installed);
  const Icon = readiness.tone === "ready" ? Check : readiness.tone === "pending" ? HardDriveDownload : WifiOff;

  return (
    <div className="app-install">
      <div className="writing-profile-heading">
        <strong>The app</strong>
        <span>{readiness.detail}</span>
      </div>
      <div className="app-install-status" data-state={readiness.tone}>
        <Icon size={14} aria-hidden="true" />
        <span>{readiness.label}</span>
      </div>
      {canInstall && !installed ? (
        <div className="writing-profile-transfer">
          <Button
            size="sm"
            variant="outline"
            disabled={installing}
            onClick={async () => {
              setMessage("Waiting for your browser's install choice…");
              const outcome = await install();
              setMessage(
                outcome === "accepted"
                  ? "Install accepted. Your browser will finish adding Draftwise to this device."
                  : outcome === "dismissed"
                    ? "No problem. Nothing was installed and your drafts are unchanged."
                    : "This browser would not open the install prompt. Your drafts are unchanged.",
              );
            }}
          >
            <Download size={13} aria-hidden="true" /> {installing ? "Waiting for browser…" : "Install Draftwise"}
          </Button>
        </div>
      ) : null}
      <p className="writing-profile-transfer-message" role="status" aria-live="polite" aria-atomic="true">{message ?? ""}</p>
    </div>
  );
}
