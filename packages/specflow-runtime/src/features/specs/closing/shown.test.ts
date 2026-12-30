import type { PublicClosing } from '@nevo/specflow-engine';
import { expect, it } from 'vitest';

import { shownClosing } from './shown';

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
  };

  expect(shownClosing(closing, { seesRepository: true })).toMatchObject({
    changeRequest: link(81),
    branchChangeRequest: branchRequest,
  });
  const hidden = shownClosing(closing, { seesRepository: false });
  expect(hidden).not.toHaveProperty('changeRequest');
  expect(hidden).not.toHaveProperty('branchChangeRequest');
});
