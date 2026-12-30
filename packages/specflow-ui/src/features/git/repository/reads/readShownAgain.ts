import type { QueryClient } from '@tanstack/react-query';
import { commitChangesKeys } from '../../changes/queries';
import { readCheckoutAgain } from '../../read-model';

/** Everything that says what stands beside the page, after one of these reads failed. */
export const readShownAgain = (client: QueryClient, specId: string) =>
  Promise.all([
    readCheckoutAgain(client, specId),
    client.invalidateQueries({ queryKey: commitChangesKeys.manifest(specId, 'current') }),
  ]);
