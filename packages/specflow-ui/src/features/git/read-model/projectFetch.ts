import type { QueryClient } from '@tanstack/react-query';
import type { ProjectRepository, RepositoryRemoteState } from '@nevo/specflow-contracts/specs';
import { projectRepositoryKeys } from './keys';
import { readAnew } from './ownOperation';

/** Everything but the fetch: when it changed, what the host was asked about is another state. */
const gitOf = ({ fetch: _fetch, ...git }: ProjectRepository) => JSON.stringify(git);

const fetchOf = ({ fetch }: Extract<RepositoryRemoteState, { fetch?: unknown }>) => ({
  ...(fetch?.at === undefined ? {} : { at: fetch.at }),
  ...(fetch?.failure ? { failure: { kind: fetch.failure.kind } } : {}),
});

const shownIn = (client: QueryClient) =>
  client.getQueryData<ProjectRepository>(projectRepositoryKeys.repository);

/** The host is asked again only when Git has something else than it was asked about. */
export async function readProjectAgain(client: QueryClient): Promise<void> {
  const before = shownIn(client);
  await readAnew(client, () =>
    client.invalidateQueries({ queryKey: projectRepositoryKeys.repository }),
  );
  const after = shownIn(client);
  if (!before || !after || gitOf(before) !== gitOf(after)) {
    await readAnew(client, () =>
      client.invalidateQueries({ queryKey: projectRepositoryKeys.changeRequests }),
    );
  }
}

/** What a fetch from the remote changes in the project's own read, whichever screen asked for it. */
export async function readProjectAfterFetch(
  client: QueryClient,
  answer: RepositoryRemoteState,
): Promise<void> {
  const before = shownIn(client);
  if (answer.remote && before) {
    const fetch = fetchOf(answer);
    // The Runtime may answer with the fetch the page already shows.
    if (JSON.stringify(fetch) === JSON.stringify(before.fetch ?? {})) {
      return;
    }

    if (fetch.failure) {
      // It moved nothing.
      client.setQueryData<ProjectRepository>(projectRepositoryKeys.repository, {
        ...before,
        fetch,
      });

      return;
    }
  }

  await readProjectAgain(client);
}
