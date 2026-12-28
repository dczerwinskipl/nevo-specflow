import { createHttpClient } from '@nevo/http-client';
import { describe, expect, it } from 'vitest';
import { createApiTransport } from '../../../api';
import { createRuntimeWorkflowExecutionApi } from './api';

/** The API over the real HTTP client, and the addresses it asked for. */
function recorded() {
  const asked: string[] = [];
  const http = createHttpClient();
  http.axios.defaults.adapter = (config) => {
    asked.push(http.axios.getUri(config));

    return Promise.resolve({ data: {}, status: 200, statusText: 'OK', headers: {}, config });
  };

  return {
    asked,
    api: createRuntimeWorkflowExecutionApi(createApiTransport(http, { operation: 'workflow' })),
  };
}

// The Runtime's own test of these routes (`step-execution/endpoint.test.ts`) asks the same addresses.
describe.each([
  [{ specId: 's1' }, '/api/specs/s1/workflow/agent-execution'],
  [{ specId: 's1', taskId: 't1' }, '/api/specs/s1/tasks/t1/workflow/agent-execution'],
])('the addresses of the reads of agent work, %o', (subject, base) => {
  it('writes the attempt and the switch as text the Runtime takes', async () => {
    const { api, asked } = recorded();
    const attempt = { step: 'implement', attempt: 2 };
    await api.checkAgentInterrupt(subject, attempt);
    await api.checkHeldSuspensionSecure(subject, attempt);
    await api.listSecuredWork(subject);
    await api.listSecuredWork(subject, undefined, { all: true });

    expect(asked).toEqual([
      `${base}/interrupt/check?step=implement&attempt=2`,
      `${base}/secure/check?step=implement&attempt=2`,
      `${base}/secured-work`,
      `${base}/secured-work?all=true`,
    ]);
  });
});
