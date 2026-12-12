/**
 * Whether saving the account is working, for the one calm notice that tells the visitor when it is not (components/SaveNotice.tsx).
 *
 * The account is saved to the server after every change (lib/storage.ts). When that fails the app itself keeps working from memory, so without a
 * word the visitor would think their changes were kept. This remembers the failure and nothing else: no error text, no status code.
 *
 * A "streak" is a run of failed saves with no good one between them. The notice is shown once for a streak: more failures do not show it again,
 * and a visitor who closed it is not asked again, until a save works (which ends the streak) and a later one fails.
 *
 *   "failed"       the save did not go through (no connection, a server error): worth trying again
 *   "unavailable"  this deployment cannot save at all (no database set up): trying again will not help
 */
export type SaveProblem = "failed" | "unavailable";
export type SaveStatus = { problem: SaveProblem | null; dismissed: boolean };

export interface SaveTracker {
  /** the current state; the same object until something changes (for useSyncExternalStore) */
  get(): SaveStatus;
  subscribe(listener: () => void): () => void;
  /** one save finished: it worked (ends the streak), or it did not */
  report(outcome: "ok" | SaveProblem): void;
  /** the visitor closed the notice: it stays closed for the rest of this streak */
  dismiss(): void;
  /** who saves again when the visitor asks (the provider registers it); resolves to whether that save worked */
  setRetry(fn: (() => Promise<boolean>) | null): void;
  retry(): Promise<boolean>;
}

export function createSaveTracker(): SaveTracker {
  let state: SaveStatus = { problem: null, dismissed: false };
  let retryFn: (() => Promise<boolean>) | null = null;
  const listeners = new Set<() => void>();
  const set = (next: SaveStatus) => {
    if (next.problem === state.problem && next.dismissed === state.dismissed) return;
    state = next;
    for (const l of [...listeners]) l();
  };
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    report(outcome) {
      if (outcome === "ok") return set({ problem: null, dismissed: false });
      // a streak already under way keeps its "closed" choice; "unavailable" is the more final of the two, so it is not softened back to "failed"
      set({ problem: state.problem === "unavailable" ? "unavailable" : outcome, dismissed: state.problem !== null && state.dismissed });
    },
    dismiss() {
      if (state.problem !== null) set({ problem: state.problem, dismissed: true });
    },
    setRetry(fn) {
      retryFn = fn;
    },
    async retry() {
      return retryFn ? retryFn() : false;
    },
  };
}

/** The one tracker the app uses. */
export const saveStatus: SaveTracker = createSaveTracker();

/** The words of the notice: plain, no blame, no error text. */
export const SAVE_NOTICE_FAILED = "Couldn't save your changes. They may be lost if you refresh.";
export const SAVE_NOTICE_UNAVAILABLE = "Saving isn't available here, so your changes will be lost if you refresh.";
