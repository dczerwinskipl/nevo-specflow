import { AttributionRefusalError } from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import { SessionError } from '../../sessions';
import { firstStepRefusal } from './refusal';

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
          'Commit these files from Repository.',
          { paths: [run], count: 1 },
        ),
      ),
    ).toMatchObject({
      code: 'WORKFLOW_OWNER_STATE_UNCOMMITTED',
      agent: { kind: 'unavailable', reason: 'owner-state-uncommitted', paths: [run], count: 1 },
      detail: 'Commit these files from Repository.',
    });
  });
});
