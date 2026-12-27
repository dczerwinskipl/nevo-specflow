import { useState } from 'react';
import type { BranchUpdatePreview, TakenBackChoice } from '@nevo/specflow-contracts/specs';

interface Answer {
  readonly choice: TakenBackChoice;
  /** What was asked. */
  readonly about: string;
  /** When the preview the person asked to read again was read; the next read is the one asked for. */
  readonly readAgain?: number;
}

/** What the person decides about; not the fingerprint, which any commit changes. */
function questionOf(preview: BranchUpdatePreview): string | undefined {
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
 * What an open dialog was told to do with work the integration branch took back. The preview can be
 * read again under it: the same question keeps its answer, and an answer to another one makes the
 * dialog `outdated`, never a choice nobody made. `readAt`: when the last read of the preview ended,
 * also one that failed or brought the same.
 */
export function useTakenBackChoice(preview: BranchUpdatePreview, open: boolean, readAt: number) {
  const [answer, setAnswer] = useState<Answer>();
  const about = questionOf(preview);
  if (answer && !open) {
    setAnswer(undefined);
  } else if (answer?.readAgain !== undefined && answer.readAgain !== readAt) {
    setAnswer(answer.about === about ? { choice: answer.choice, about } : undefined);
  }

  const outdated = answer !== undefined && answer.readAgain === undefined && answer.about !== about;

  return {
    choice: answer && answer.about === about ? answer.choice : ('keep' as const),
    outdated,
    choose: (choice: TakenBackChoice) =>
      setAnswer(about === undefined ? undefined : { choice, about }),
    /** The person asks for a new preview. */
    onReadAgain: () =>
      setAnswer(answer && !outdated ? { ...answer, readAgain: readAt } : undefined),
  };
}
