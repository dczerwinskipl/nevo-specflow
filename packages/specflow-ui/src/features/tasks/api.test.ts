import { createHttpClient } from '@nevo/http-client';
import { describe, expect, it, vi } from 'vitest';
import { createRuntimeTaskApi } from './api';
import { createRuntimeWorkflowExecutionApi } from './execution/api';
import { taskKeys } from './queries';

describe('Task feature HTTP and query identity', () => {
  it('uses the injected HttpClient and encodes both path params', async () => {
    const http = createHttpClient();
    const get = vi.spyOn(http, 'get').mockResolvedValue({});
    const signal = new AbortController().signal;
    await createRuntimeTaskApi(http).getTask('spec 1', 'TASK/02', signal);
    expect(get).toHaveBeenCalledWith('/api/specs/spec%201/tasks/TASK%2F02', { signal });
  });

  it('reads and decides the findings of the subject’s own run', async () => {
    const transport = { get: vi.fn(), post: vi.fn() };
    const api = createRuntimeWorkflowExecutionApi(transport as never);
    const input = { finding: 'F2', state: 'rejected' as const, reason: 'Not a problem.' };
    await api.findings({ specId: 'spec 1' });
    await api.decideFinding({ specId: 'spec 1', taskId: 'TASK/02' }, input);
    expect(transport.get.mock.calls[0]![0]).toBe('/api/specs/spec%201/workflow/findings');
    expect(transport.post).toHaveBeenCalledWith(
      '/api/specs/spec%201/tasks/TASK%2F02/workflow/findings/decision',
      input,
      { operation: 'workflow.findings-decision' },
    );
  });

  it('preserves the Specification-scoped cache invalidation hierarchy', () => {
    expect(taskKeys.detail('a', 't')).toEqual(['specifications', 'a', 'task', 't']);
  });
});
