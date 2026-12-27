import { QueryClient } from '@tanstack/react-query';
import { expect, it } from 'vitest';
import { branchUpdateKeys, changeRequestKeys, checkoutGitKey } from '../../git/read-model';
import { invalidateAfterClose } from '../execution/specification/close/closeQueries';
import { invalidateAfterTaskChange } from './queries';

const REPOSITORY = [
  checkoutGitKey('nevo-6'),
  branchUpdateKeys.status('nevo-6'),
  branchUpdateKeys.remote('nevo-6'),
  changeRequestKeys.list('nevo-6'),
];

// A commit, a stash, a discard, a switch of the agent and a Close all end in one of these two.
it.each([
  ['a workflow command', invalidateAfterTaskChange],
  ['a Close', invalidateAfterClose],
])('leaves nothing the Repository page read before %s', async (_name, invalidate) => {
  const client = new QueryClient();
  const other = changeRequestKeys.list('nevo-7');
  [...REPOSITORY, other].forEach((key) => client.setQueryData([...key], {}));

  await invalidate(client, 'nevo-6');

  expect(REPOSITORY.map((key) => client.getQueryState([...key])?.isInvalidated)).toEqual(
    REPOSITORY.map(() => true),
  );
  expect(client.getQueryState([...other])?.isInvalidated).toBe(false);
});
