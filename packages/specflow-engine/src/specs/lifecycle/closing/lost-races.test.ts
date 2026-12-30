import { expect, it, vi } from 'vitest';

import type { SpecFlowEngine } from '../../../application';
import { CloseOperationError, type CloseJournal } from '../model';
import { cancelClosing } from './advance';
import { requestJournal } from './request-journal.test-support';

const store = vi.hoisted(() => ({ read: vi.fn(), publish: vi.fn() }));

vi.mock(import('../journal/store'), async (original) => ({
  ...(await original()),
  readCloseJournal: store.read,
}));
vi.mock(import('../close/checkpoint'), async (original) => ({
  ...(await original()),
  publishCloseCheckpoint: store.publish,
}));

const project = {
  projectId: '11111111-1111-4111-8111-111111111111',
  gitInstanceId: '22222222-2222-4222-8222-222222222222',
  homeRoot: 'home',
};
const engine = { context: { project }, closing: {} } as unknown as SpecFlowEngine;

it('a cancel that lost every race says so and does not look like one that is under way', async () => {
  const journal: CloseJournal = requestJournal(project as never, 'request-waiting');
  store.read.mockResolvedValue(journal);
  store.publish.mockRejectedValue(new CloseOperationError('CLOSE_CONFLICT', 'moved'));

  await expect(cancelClosing(engine, journal.plan.operationId, 'local:owner')).rejects.toThrow(
    'was not cancelled',
  );
  expect(store.publish).toHaveBeenCalledTimes(3);
});
