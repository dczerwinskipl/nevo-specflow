import { useState } from 'react';
import type { BranchUpdatePreview, TakenBackChoice } from '@nevo/specflow-contracts/specs';

type AskedAbout = Pick<BranchUpdatePreview, 'merged'>;

interface Answer {
  /** What was asked. */
  readonly about: string;
  /** Without one the update was asked for before a choice was made. */
  readonly choice?: TakenBackChoice;
}

/** What the person decides about; not the fingerprint, which any commit changes. */
function questionOf(preview: AskedAbout): string | undefined {
  const takenBack = preview.merged?.takenBack;

  return (
    takenBack &&
    JSON.stringify([
      takenBack.references,
      takenBack.count,
      takenBack.paths,
      takenBack.canKeep,
      takenBack.remove.consequences,
    ])
  );
}

/**
 * What an open dialog was told to do with work the integration branch took back. Nothing is chosen
 * for the person. The preview can be read again under the dialog: the same question keeps its
 * answer, another one starts without.
 */
export function useTakenBackChoice(preview: AskedAbout, open: boolean) {
  const [answer, setAnswer] = useState<Answer>();
  const about = questionOf(preview);
  const isCurrent = open && answer?.about === about;
  if (answer && !isCurrent) {
    setAnswer(undefined);
  }

  const current = isCurrent ? answer : undefined;

  return {
    choice: current?.choice,
    /** The update was asked for without a choice. */
    missing: current !== undefined && current.choice === undefined,
    choose: (choice: TakenBackChoice) =>
      setAnswer(about === undefined ? undefined : { about, choice }),
    onMissing: () => setAnswer(about === undefined ? undefined : { about }),
  };
}
