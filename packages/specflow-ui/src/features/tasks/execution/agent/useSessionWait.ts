import { useEffect, useRef } from 'react';
import { focusManager } from '@tanstack/react-query';
import type { ManagedSessionsApi } from '../../../sessions';
import { usePolling } from './usePolling';

/**
 * How often a waiting dialog reads the check without being told to. The Session's own events are
 * what unlocks it; this only covers what sends none (a provider that became ready, the finished
 * attempt's commit after its Turn ended, a lost stream). One read of the check with 20 Sessions
 * takes the Runtime about 8 ms, so six a minute cost it nothing that matters.
 */
export const SESSION_WAIT_REFRESH_MS = 10_000;

/**
 * While the selected Session cannot be continued only for now, finds out when it can: `read` runs
 * when a Turn of that Session ends (`turnOf`: the Session whose event stream is followed), when the
 * owner comes back to the window, and every {@link SESSION_WAIT_REFRESH_MS} while it is visible.
 */
export function useSessionWait({
  waiting,
  turnOf,
  api,
  read,
}: {
  readonly waiting: boolean;
  readonly turnOf: string | undefined;
  readonly api: Pick<ManagedSessionsApi, 'watch'>;
  readonly read: () => unknown;
}) {
  const latest = useRef({ api, read });
  useEffect(() => {
    latest.current = { api, read };
  });

  useEffect(() => {
    if (turnOf === undefined) {
      return undefined;
    }

    const controller = new AbortController();
    void followTurnEnds(turnOf, latest.current.api, controller.signal, () => {
      void latest.current.read();
    });

    return () => controller.abort();
  }, [turnOf]);

  useEffect(
    () =>
      waiting
        ? focusManager.subscribe((focused) => {
            if (focused) {
              void latest.current.read();
            }
          })
        : undefined,
    [waiting],
  );
  usePolling(waiting, read, SESSION_WAIT_REFRESH_MS);
}

async function followTurnEnds(
  sessionId: string,
  api: Pick<ManagedSessionsApi, 'watch'>,
  signal: AbortSignal,
  ended: () => void,
) {
  try {
    let behind = true;
    while (behind && !signal.aborted) {
      behind = false;
      for await (const event of api.watch(sessionId, undefined, signal, () => undefined)) {
        if (signal.aborted) {
          return;
        }

        if (event === undefined) {
          // The stream skipped changes and starts again from now: the end may be among them.
          behind = true;
          ended();
        } else if ('projection' in event.changes && event.changes.projection?.activeTurn === null) {
          ended();
        }
      }
    }
  } catch {
    // No stream (refused, lost): the visible window's own reads go on.
  }
}
