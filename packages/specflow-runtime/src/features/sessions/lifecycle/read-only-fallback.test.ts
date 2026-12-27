import { randomUUID } from 'node:crypto';
import { SessionLimits } from '@nevo/specflow-contracts/sessions';
import { expect, it } from 'vitest';
import { claudeUserMessage } from '../providers/claude/requests';
import { withWriteAccessNote } from './read-only-fallback';

it.each([
  { access: 'read-only', gitOperation: { kind: 'cherry-pick', startedBy: 'specflow' } },
  { access: 'writing-restored' },
] as const)('fits the $access note ahead of the largest admitted message', (note) => {
  const message = withWriteAccessNote(note, 'x'.repeat(SessionLimits.messageBytes));
  expect(claudeUserMessage(message, randomUUID()).message.content).toBe(message);
});
