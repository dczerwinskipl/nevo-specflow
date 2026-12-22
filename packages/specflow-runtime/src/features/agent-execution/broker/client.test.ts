import { describe, expect, it } from 'vitest';

import { openBrokerEndpoint } from './endpoint';
import { sendAgentBrokerRequest } from './client';

describe('agent broker client', () => {
  it('reports the local connection failure code when a Turn broker is unreachable', async () => {
    const endpoint = await openBrokerEndpoint();
    try {
      await expect(
        sendAgentBrokerRequest({
          endpoint: endpoint.path,
          capability: 'nvcap_test',
          requestId: 'test-request',
          operation: { name: 'workflow.previous', specId: 'spec', agentAttemptId: 'attempt' },
        }),
      ).rejects.toThrow(/The agent broker of this Turn is not reachable \([A-Z]+\)\./u);
    } finally {
      await endpoint.dispose();
    }
  });
});
