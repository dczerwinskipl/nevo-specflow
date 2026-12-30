import { useState } from 'react';
import type { BranchUpdateEnded } from './statusView';

interface Ended {
  readonly how: BranchUpdateEnded;
  readonly operationId: string | undefined;
  /** Of the first preview read after it. */
  readonly fingerprint?: string;
}

/**
 * How the last update of this page ended. It belongs to the preview read after it: another update, or
 * a branch that changed since, ends it.
 */
export function useEndedUpdate({
  operationId,
  fingerprint,
  isAwaited,
}: {
  readonly operationId: string | undefined;
  readonly fingerprint: string | undefined;
  /** What is shown was read before the update ended. */
  readonly isAwaited: boolean;
}) {
  const [ended, setEnded] = useState<Ended | undefined>(undefined);
  if (ended && !isAwaited) {
    if (operationId !== undefined && operationId !== ended.operationId) {
      setEnded(undefined);
    } else if (fingerprint !== undefined && fingerprint !== ended.fingerprint) {
      setEnded(ended.fingerprint === undefined ? { ...ended, fingerprint } : undefined);
    }
  }

  return {
    how: ended?.how,
    end: (how: BranchUpdateEnded, ofOperation: string | undefined) =>
      setEnded({ how, operationId: ofOperation }),
    forget: () => setEnded(undefined),
  };
}
