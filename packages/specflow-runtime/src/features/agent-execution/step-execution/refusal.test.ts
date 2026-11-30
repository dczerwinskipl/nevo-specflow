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
});
