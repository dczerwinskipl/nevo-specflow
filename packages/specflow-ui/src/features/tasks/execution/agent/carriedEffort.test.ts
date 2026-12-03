import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '../../../specs/read-model';
import { carriedEffort } from './carriedEffort';

const session = (patch: Partial<SessionSummary>): SessionSummary => ({
  id: 's',
  title: 'Session',
  providerId: 'claude',
  modelId: 'opus',
  agentStep: { stepId: 'gather', stepTitle: 'Gather', attempt: 1 },
  updatedAt: '2026-11-27T10:00:00Z',
  ...patch,
});
const agent = { providerId: 'claude', modelId: 'opus' };
const offered = ['low', 'medium', 'high'];

describe('carriedEffort', () => {
  it('carries the latest effort of the same subject, provider and model', () => {
    const sessions = [
      session({ id: 'a', effort: 'medium', updatedAt: '2026-11-27T09:00:00Z' }),
      session({ id: 'b', effort: 'high', updatedAt: '2026-11-27T11:00:00Z' }),
    ];

    expect(carriedEffort(sessions, {}, agent, offered)).toBe('high');
  });

  it('ignores another Task, another model and an effort the model does not offer', () => {
    expect(
      carriedEffort(
        [
          session({
            effort: 'high',
            agentStep: { stepId: 'x', stepTitle: 'X', attempt: 1, taskId: 't1' },
          }),
          session({ effort: 'high', modelId: 'sonnet' }),
        ],
        {},
        agent,
        offered,
      ),
    ).toBeUndefined();
    expect(carriedEffort([session({ effort: 'max' })], {}, agent, offered)).toBeUndefined();
  });
});
