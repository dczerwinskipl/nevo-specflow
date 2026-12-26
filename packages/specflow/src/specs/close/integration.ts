import {
  fetchProjectRemote,
  readProjectIntegrationBranch,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

/** A fetch attempted this recently is not repeated for a Close. */
const RECENT_FETCH_SECONDS = 60;
/** A remote that does not answer delays a Close by no more than about this. */
const FETCH_TIMEOUT_MS = 10_000;

/**
 * Fetches before a Close reads the integration branch, and answers the project's one: the only
 * branch `specs branch pull --integration` moves. Best effort: without an answer from the remote the
 * Close goes on with the last fetched state.
 */
export async function fetchBeforeClose(
  engine: SpecFlowEngine,
  stderr: (line: string) => void,
): Promise<{ readonly integrationBranch?: string }> {
  try {
    const integrationBranch = await readProjectIntegrationBranch(engine);
    const state = await fetchProjectRemote(engine, {
      ifOlderThanSeconds: RECENT_FETCH_SECONDS,
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    if (state.remote !== null && state.fetch?.failure !== undefined) {
      const { at } = state.fetch;
      stderr(
        `The fetch from ${state.remote.name} failed. ` +
          (at === undefined ? 'Using the last fetched state.' : `Using the state fetched ${at}.`),
      );
    }

    return { integrationBranch };
  } catch {
    // Git off, or no integration branch: the Close reads the same facts and says what is wrong.
    return {};
  }
}
