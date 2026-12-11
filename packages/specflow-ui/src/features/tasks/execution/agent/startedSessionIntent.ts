import { useLayoutEffect, useRef, useState } from 'react';

/**
 * The owner's intent to follow an agent start they sent (open its Session). A start arms it and
 * receives a token; when the start answers, `settle` acts only if that token is still current.
 * The owner withdraws it by closing the start's dialog while it is sent (`cancel`), by leaving the
 * screen or by switching to another subject. A dialog that unmounts because the start moved the
 * workflow on does not withdraw it: the intent belongs to the screen, and the start's own mutation
 * settles it (mutation-level callbacks run whether or not the dialog is still shown).
 */
export interface StartedSessionIntent<Result> {
  /** A start is being sent: its token, to settle with. */
  readonly arm: () => number;
  /** The owner no longer wants to follow the start being sent. */
  readonly cancel: () => void;
  /** The start answered: acts once, and only while its token is current. */
  readonly settle: (token: number | undefined, result: Result) => void;
  /** The start failed: its token is no longer current (a newer start's is kept). */
  readonly release: (token: number | undefined) => void;
}

/**
 * The screen's intent for one subject (`subjectKey`, e.g. `specId:taskId`): withdrawn when the key
 * changes or the screen unmounts. `onStarted` is what following the start does.
 */
export function useStartedSessionIntent<Result>(
  subjectKey: string,
  onStarted: (result: Result) => void,
): StartedSessionIntent<Result> {
  const current = useRef<number | undefined>(undefined);
  const latest = useRef(onStarted);
  useLayoutEffect(() => {
    latest.current = onStarted;
  });
  // Withdrawn in the commit that shows another subject (a layout cleanup runs synchronously there; a
  // passive one would leave a moment in which the old subject's start could still open its Session).
  useLayoutEffect(
    () => () => {
      current.current = undefined;
    },
    [subjectKey],
  );
  const [intent] = useState<StartedSessionIntent<Result>>(() => {
    let issued = 0;

    return {
      arm: () => {
        issued += 1;
        current.current = issued;

        return issued;
      },
      cancel: () => {
        current.current = undefined;
      },
      settle: (token, result) => {
        if (token === undefined || token !== current.current) {
          return;
        }

        current.current = undefined;
        latest.current(result);
      },
      release: (token) => {
        if (token !== undefined && token === current.current) {
          current.current = undefined;
        }
      },
    };
  });

  return intent;
}
