"use client";

import React, { useState, useSyncExternalStore } from "react";
import { CloudOff, X } from "lucide-react";
import { SAVE_NOTICE_FAILED, SAVE_NOTICE_UNAVAILABLE, saveStatus } from "@/lib/save-status";

/**
 * A calm notice, at the top of the page, for when the account could not be saved (lib/save-status.ts says when). It sits in the page like the
 * cookie notice does, so it never covers the tab bar or a control; it is shown once for a run of failed saves and goes by itself when a save works.
 * The wording is plain and has no error text. An icon and words carry the meaning, not a colour, so it reads the same in the colour-blind look.
 */
export default function SaveNotice({ className = "" }: { className?: string }) {
  const status = useSyncExternalStore(saveStatus.subscribe, saveStatus.get, saveStatus.get);
  const [trying, setTrying] = useState(false);
  if (status.problem === null || status.dismissed) return null;
  const canRetry = status.problem === "failed";
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="save-notice"
      data-problem={status.problem}
      className={"mb-2 rounded-lg border border-amber-200 bg-amber-50 py-2 pl-3 pr-1 text-[12.5px] leading-snug text-amber-900 " + className}
    >
      <div className="flex items-start gap-2">
        <CloudOff size={16} aria-hidden className="mt-px shrink-0" />
        <p data-testid="save-notice-text" className="min-w-0 flex-1">
          {status.problem === "failed" ? SAVE_NOTICE_FAILED : SAVE_NOTICE_UNAVAILABLE}
        </p>
        <button
          type="button"
          aria-label="Dismiss this notice"
          data-testid="save-notice-dismiss"
          onClick={() => saveStatus.dismiss()}
          data-compact
          className="-mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-amber-900"
        >
          <X size={16} aria-hidden />
        </button>
      </div>
      {canRetry && (
        <button
          type="button"
          data-testid="save-notice-retry"
          data-compact
          disabled={trying}
          onClick={async () => {
            setTrying(true);
            try {
              await saveStatus.retry();
            } finally {
              setTrying(false);
            }
          }}
          className="ml-6 mt-0.5 h-8 rounded-lg pr-3 text-left font-semibold underline underline-offset-2 disabled:no-underline"
        >
          {trying ? "Trying again…" : "Try again"}
        </button>
      )}
    </div>
  );
}
