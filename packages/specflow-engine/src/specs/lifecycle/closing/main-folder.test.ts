import { beforeEach, expect, it, vi } from 'vitest';

import type { SpecFlowEngine } from '../../../application';
import { WorkspaceRegistryError } from '../../../project/workspace/registry/types';
import { SharedResourceError } from '../../durable';
import { SpecificationError } from '../../model';
import { CloseOperationError, type GitClosePlan } from '../model';
import { mainFolderOf } from './main-folder';
import { requestJournal } from './request-journal.test-support';

const calls = vi.hoisted(() => ({ rebind: vi.fn(), read: vi.fn() }));

vi.mock(import('../close/rebind'), async (original) => ({
  ...(await original()),
  rebindToMainFolder: calls.rebind,
}));
vi.mock(import('../../repository'), async (original) => ({
  ...(await original()),
  readWorkspaceSpecification: calls.read,
}));

const project = {
  projectId: '11111111-1111-4111-8111-111111111111',
  gitInstanceId: '22222222-2222-4222-8222-222222222222',
  homeRoot: 'home',
};
const engine = { context: { project } } as unknown as SpecFlowEngine;
const journal = requestJournal(project as never, 'merge-confirmed');
const mainFolder = mainFolderOf(engine, journal.plan as GitClosePlan);

beforeEach(() => vi.resetAllMocks());

it.each([
  [new SharedResourceError('RESOURCE_CONFLICT', 'held'), 'busy'],
  [new WorkspaceRegistryError('REGISTRY_CONFLICT', 'moved'), 'binding-changed'],
  [new CloseOperationError('CLOSE_RECOVERY_REQUIRED', 'gone'), 'binding-changed'],
])('says why the Specification cannot move: %s', async (error, reason) => {
  calls.rebind.mockRejectedValue(error);

  expect(await mainFolder.rebind(journal)).toBe(reason);
});

it('does not hide a defect', async () => {
  calls.rebind.mockRejectedValue(new TypeError('defect'));

  await expect(mainFolder.rebind(journal)).rejects.toThrow(TypeError);
});

it('tells a missing archive from a Specification that cannot be read', async () => {
  calls.read.mockResolvedValueOnce({ location: 'archive' });
  expect(await mainFolder.archiveProblem()).toBeUndefined();
  calls.read.mockResolvedValueOnce({ location: 'active' });
  expect(await mainFolder.archiveProblem()).toBe('archive-missing');
  calls.read.mockRejectedValueOnce(new SpecificationError('SPEC_NOT_FOUND', 'none'));
  expect(await mainFolder.archiveProblem()).toBe('archive-missing');
  calls.read.mockRejectedValueOnce(new SpecificationError('SPEC_SOURCE_INVALID', 'damaged'));
  expect(await mainFolder.archiveProblem()).toBe('specification-unreadable');
});
