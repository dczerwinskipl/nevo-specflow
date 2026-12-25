import type { ActionProjection } from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import { demoAgentAvailability } from './demo/agent-availability';
import { withoutSessionCandidates } from './session-candidates';

const subject = { kind: 'specification', specId: 's' } as const;
const option = { sessionId: 's1' };
const agent = {
  kind: 'available',
  launch: { archetype: 'a', provider: 'p', model: 'm' },
  session: { reuse: [option], candidates: [{ sessionId: 's1', option }], facts: {} },
};
const nextAt = (kind: 'not-started' | 'ready' | 'blocked') =>
  ({
    subject,
    position: { kind, next: { step: { id: 'x' }, human: true, agent } },
    actions: {},
  }) as unknown as ActionProjection;
const handed = {
  subject,
  position: { kind: 'active' },
  actions: { handToAgent: { step: 'x', attempt: 1, agent } },
} as unknown as ActionProjection;

describe('the projection the actions route serves', () => {
  it.each([
    ['ready', nextAt('ready')],
    ['blocked', nextAt('blocked')],
    ['an attempt of the owner', handed],
  ])(
    'has the listed Sessions and nothing the Runtime chooses from: %s',
    async (_name, projection) => {
      for (const given of [projection, await demoAgentAvailability(subject, projection)]) {
        const text = JSON.stringify(withoutSessionCandidates(given));
        expect(text).toContain('"reuse":[{"sessionId":"s1"}]');
        expect(text).not.toContain('candidates');
        expect(text).not.toContain('facts');
      }
    },
  );
});
