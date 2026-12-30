import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { SpecFlowEngine } from '../../application';
import type { ResolvedProjectHome } from '../../project/home/home';
import { resolveSpecificationForRead } from '../discovery';
import {
  requestJournal,
  type RequestStage,
} from '../lifecycle/closing/request-journal.test-support';
import { publishCloseJournal } from '../lifecycle/journal/store';
import { fingerprintCloseIntent } from '../lifecycle/model';
import { readClosings, readClosingsOf } from './closing';

vi.mock('../discovery', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../discovery')>()),
  resolveSpecificationForRead: vi.fn(),
}));

let engine: SpecFlowEngine;
beforeEach(async () => {
  const homeRoot = await realpath(await mkdtemp(join(tmpdir(), 'closings-')));
  const project = {
    projectId: '11111111-1111-4111-8111-111111111111',
    gitInstanceId: '22222222-2222-4222-8222-222222222222',
    homeRoot,
    stateRoot: homeRoot,
  };
  engine = { context: { project } as ResolvedProjectHome } as SpecFlowEngine;
});
afterEach(() => rm(engine.context.project.homeRoot, { recursive: true, force: true }));

const isIn = (location: 'active' | 'archive') =>
  vi.mocked(resolveSpecificationForRead).mockResolvedValue({
    status: 'available',
    specification: { location },
  } as Awaited<ReturnType<typeof resolveSpecificationForRead>>);

/** A Close of the one Specification that got into the integration branch `at`; answers its id. */
async function closed(operationId: string, at: string, stage: RequestStage): Promise<string> {
  const journal = requestJournal(engine.context.project, stage);
  const { specId } = journal.plan;
  const fingerprint = fingerprintCloseIntent({
    kind: 'specification-close',
    operationId,
    specId,
    integrateToTargetBranch: true,
  });
  await publishCloseJournal(engine.context, {
    ...journal,
    plan: { ...journal.plan, operationId, fingerprint },
    request: {
      ...journal.request!,
      branch: `specflow/archive-nevo-12-${operationId.slice(0, 8)}`,
      changeRequest: { ...journal.request!.changeRequest!, number: Number(at.slice(8, 10)) },
      merged: { ...journal.request!.merged!, at },
    },
  });

  return specId;
}

const NEWER = '00000000-1111-4111-8111-111111111111';
const OLDER = 'ffffffff-1111-4111-8111-111111111111';

it('tells the last Close of a Specification that was closed again, whatever its journal is called', async () => {
  const specId = await closed(NEWER, '2026-12-30T10:00:00.000Z', 'completed');
  await closed(OLDER, '2026-12-28T10:00:00.000Z', 'completed');
  isIn('archive');

  const last = { closedAt: '2026-12-30T10:00:00.000Z', changeRequest: { number: 30 } };
  expect((await readClosings(engine)).closed).toMatchObject([
    { changeRequest: { number: 28 } },
    last,
  ]);
  expect(await readClosingsOf(engine, specId)).toMatchObject({ closed: last });
});

it('does not call one closed that was opened again', async () => {
  const specId = await closed(OLDER, '2026-12-28T10:00:00.000Z', 'completed');
  isIn('active');
  expect(await readClosingsOf(engine, specId)).toEqual({});

  // Closed again, while the worktree still has its files as active.
  await closed(NEWER, '2026-12-30T10:00:00.000Z', 'merge-confirmed');
  expect(await readClosingsOf(engine, specId)).toMatchObject({
    closing: { step: 'local-branch' },
    closed: { closedAt: '2026-12-30T10:00:00.000Z' },
  });
});
