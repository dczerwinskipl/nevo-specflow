import {
  AttributionRefusalError,
  GitOperationInProgressError,
  WorkflowError,
} from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import { SessionError } from '../../sessions';
import { AgentUnavailableError } from '../../workflow';
import { attemptMessageRefusal, firstStepRefusal } from './refusal';

describe('a refused Turn as the agent option that explains it', () => {
  it('tells another agent in the checkout from the project limit of agents at once', () => {
    expect(
      firstStepRefusal(new SessionError('TURN_CONFLICT', 'An unfinished writer of this checkout.')),
    ).toMatchObject({ agent: { kind: 'unavailable', reason: 'checkout-busy' } });
    expect(
      firstStepRefusal(
        new SessionError('TURN_CONFLICT', '3 agents are already working.', {
          reason: 'agent-limit',
        }),
      ),
    ).toMatchObject({
      agent: {
        kind: 'unavailable',
        reason: 'agent-limit',
        detail: '3 agents are already working.',
      },
    });
  });

  it('names an unfinished Git operation, found by the attempt or by its Session', () => {
    const reason = 'git-operation-in-progress';
    const gitOperation = { kind: 'revert', startedBy: 'git' } as const;
    expect(
      firstStepRefusal(new GitOperationInProgressError('No agent was started.', gitOperation)),
    ).toEqual({
      code: 'WORKFLOW_GIT_OPERATION_IN_PROGRESS',
      agent: { kind: 'unavailable', reason, gitOperation },
      detail: 'No agent was started.',
    });
    expect(
      firstStepRefusal(new SessionError('TURN_CONFLICT', 'No agent was started.', { reason })),
    ).toMatchObject({ agent: { kind: 'unavailable', reason } });
  });

  it('always keeps the reason in words, also of a refusal that names no agent', () => {
    expect(
      firstStepRefusal(new SessionError('PROVIDER_UNAVAILABLE', 'Claude is still being checked.')),
    ).toMatchObject({
      code: 'WORKFLOW_AGENT_UNAVAILABLE',
      agent: { reason: 'provider-not-ready' },
      detail: 'Claude is still being checked.',
    });
    expect(
      firstStepRefusal(new SessionError('SESSION_INPUT_INVALID', 'A model is required.')),
    ).toMatchObject({ code: 'WORKFLOW_INPUT_INVALID', detail: 'A model is required.' });
  });

  it('explains workflow state the start does not commit as the agent option, with its files', () => {
    const run = 'specs/active/s/.execution/tasks/b.yaml';
    expect(
      firstStepRefusal(
        new AttributionRefusalError(
          'WORKFLOW_OWNER_STATE_UNCOMMITTED',
          'Commit these files on the Branch page.',
          { paths: [run], count: 1 },
        ),
      ),
    ).toMatchObject({
      code: 'WORKFLOW_OWNER_STATE_UNCOMMITTED',
      agent: { kind: 'unavailable', reason: 'owner-state-uncommitted', paths: [run], count: 1 },
      detail: 'Commit these files on the Branch page.',
    });
  });
});

describe('a message the attempt cannot take now', () => {
  it('names why the agent cannot continue, so the Session says it at once', () => {
    const option = {
      kind: 'unavailable',
      reason: 'baseline-changed',
      paths: ['docs/notes.md'],
      count: 1,
    } as const;

    expect(
      attemptMessageRefusal(new AgentUnavailableError(option, 'Files changed.')),
    ).toMatchObject({
      code: 'TURN_CONFLICT',
      message: 'Files changed.',
      details: { reason: 'agent-attempt-refused', agent: option },
    });
  });

  it('says that a workflow record cannot be read', () => {
    expect(
      attemptMessageRefusal(new WorkflowError('WORKFLOW_STATE_CORRUPT', 'Repair the record.')),
    ).toMatchObject({
      code: 'TURN_CONFLICT',
      message: 'Repair the record.',
      details: { reason: 'agent-attempt-refused' },
    });
  });

  it('leaves a refusal of the Session itself, and a defect, as they are', () => {
    expect(attemptMessageRefusal(new SessionError('TURN_CONFLICT', 'Busy.'))).toBeUndefined();
    expect(attemptMessageRefusal(new Error('defect'))).toBeUndefined();
  });
});
