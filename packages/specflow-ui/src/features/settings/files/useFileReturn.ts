import type { MouseEvent } from 'react';
import { useRouter, useRouterState } from '@tanstack/react-router';
import type { SettingsPlace } from '../pages/settingsPages';
import { settingsTarget } from '../pages/settingsPlace';

/** The ways back from a file: to the file whose link led here, and to the page it all began at. */
export function useFileReturn(from: SettingsPlace | undefined) {
  const router = useRouter();
  const { __TSR_index: current, specflowSettingsFile: visit } = useRouterState({
    select: ({ location }) => location.state,
  });
  const { originIndex, previous } = visit ?? {};

  return {
    /** A link of Settings led here, not an address opened directly. */
    opened: visit !== undefined,
    // The link pushed this visit, so the file is the entry before it.
    previous:
      previous === undefined ? undefined : { path: previous, open: () => router.history.back() },
    /** To the visit of the page itself while the history has it: it is found as it was left. */
    toPage:
      from &&
      (() => {
        if (originIndex !== undefined && current !== undefined && originIndex < current) {
          router.history.go(originIndex - current);
        } else {
          void router.navigate(settingsTarget(from));
        }
      }),
  };
}

/** A press that opens the address here; any other one (a new tab) is left to the browser. */
export const onPlainClick = (open: () => void) => (event: MouseEvent) => {
  if (event.button === 0 && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) {
    event.preventDefault();
    open();
  }
};
