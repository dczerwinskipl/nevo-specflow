import { QueryClient } from '@tanstack/react-query';
import { expect, it } from 'vitest';
import { liveReadNetwork } from './liveReads';

it('waits for the connection before a first read and fails re-reads offline once there is data', () => {
  const client = new QueryClient();
  const key = ['specifications', 'spec', 'workflow-actions'];
  expect(liveReadNetwork(client, key)).toEqual({
    networkMode: 'online',
    refetchOnReconnect: true,
  });
  client.setQueryData(key, { revision: 1 });
  expect(liveReadNetwork(client, key)).toEqual({
    networkMode: 'always',
    refetchOnReconnect: true,
  });
});
