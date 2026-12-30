import type { PublicClosing } from '@nevo/specflow-engine';
import { expect, it } from 'vitest';

import { needsSomebody, shownClosing } from './shown';

it('tells of the pull requests only a person who may see them', () => {
  const link = (number: number) => ({ number, url: `https://host.example/shop/pull/${number}` });
  const branchRequest = { ...link(80), outcome: 'new-commits' } as const;
  const closing: PublicClosing = {
    operationId: 'operation',
    specId: 'spec',
    step: 'local-branch',
    isCancelling: false,
    startedAt: '2026-12-30T08:00:00.000Z',
    startedBy: 'owner',
    workspaceId: 'workspace',
    changeRequest: link(81),
    branchRequest,
    firstCheckUntil: '2026-12-30T08:03:00.000Z',
  };

  expect(shownClosing(closing, { seesRepository: true })).toMatchObject({
    changeRequest: link(81),
    branchChangeRequest: branchRequest,
    firstCheckUntil: '2026-12-30T08:03:00.000Z',
  });
  const hidden = shownClosing(closing, { seesRepository: false });
  expect(hidden).not.toHaveProperty('changeRequest');
  expect(hidden).not.toHaveProperty('branchChangeRequest');
});

it('calls for somebody when Git fails during a cancel', () => {
  const at = '2026-12-30T08:00:00.000Z';
  const cancelled = (kind: 'files-changed' | 'git-failed') =>
    needsSomebody({
      operationId: 'operation',
      step: 'waiting',
      startedAt: at,
      cancelling: true,
      standing: { kind, at },
    });

  expect(cancelled('git-failed')).toBe(true);
  expect(cancelled('files-changed')).toBe(false);
});
