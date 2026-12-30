import { readFile, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { SpecFlowEngine } from '../../../application';
import type { ResolvedProjectHome } from '../../../project/home/home';
import { closeInProgress } from '../../../workflow/composition';
import { projectCloseOperation, projectWorkspaceCloseOperation } from '../../operations/projection';
import { closeClaims } from '../claim-source';
import { requestJournal, type RequestStage } from '../closing/request-journal.test-support';
import { isCleanupPending, isCloseEffective, type CloseJournal } from '../model';
import { assertNoPendingClose, findPendingClose } from '../pending';
import { deleteCloseJournal, listCloseJournals, publishCloseJournal } from './store';

/** What decides how an unfinished Close goes on, and what others may do beside it. */
interface Answers {
  readonly effective: boolean;
  readonly cleanupPending: boolean;
  readonly status: string;
  /** Which of the resources of its plan, its target included, nobody else gets. */
  readonly held: readonly string[];
  readonly workflowReadOnly: boolean;
  readonly refusesNewClose: boolean;
  readonly toBeFinished: boolean;
}

/**
 * Journals that closes wrote before a Close could go through a pull request, one of every stage of
 * every way to close, with the answers the code of that time gave. Recorded from real closes; the two
 * ids of the project and its folder (`<home>`) are the only things replaced.
 */
const recorded = (await readFile(new URL('./earlier-journals.ndjson', import.meta.url), 'utf8'))
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line) as { readonly answers: Answers; readonly journal: unknown });

const project = {
  projectId: '11111111-1111-4111-8111-111111111111',
  gitInstanceId: '22222222-2222-4222-8222-222222222222',
};
let context: ResolvedProjectHome;

beforeAll(async () => {
  const homeRoot = await realpath(await mkdtemp(join(tmpdir(), 'earlier-close-journals-')));
  context = { project: { ...project, homeRoot, stateRoot: homeRoot } } as ResolvedProjectHome;
});
afterAll(() => rm(context.project.homeRoot, { recursive: true, force: true }));

/** The journal as it would be in this project. */
const here = (journal: unknown): CloseJournal =>
  JSON.parse(JSON.stringify(journal), (_key, value: unknown) =>
    typeof value === 'string' && value.startsWith('<home>')
      ? context.project.homeRoot + value.slice('<home>'.length).replaceAll('/', sep)
      : value,
  ) as CloseJournal;

const refuses = (ask: () => unknown): Promise<boolean> =>
  Promise.resolve()
    .then(ask)
    .then(
      () => false,
      () => true,
    );

/** The answers for a project that has only this journal. */
async function answersOf(journal: CloseJournal): Promise<Answers> {
  const { plan, stage } = journal;
  const engine = {
    context,
    readRegistry: () =>
      Promise.resolve({
        specBindings: [
          {
            specId: plan.specId,
            workspaceId: plan.source.workspaceId,
            generation: plan.bindingGeneration,
          },
        ],
      }),
  } as unknown as SpecFlowEngine;
  const resources = [
    ...plan.resources,
    ...(plan.target
      ? ['checkout:' + plan.target.workspaceId, 'ref:refs/heads/' + plan.target.branch]
      : []),
  ];
  const held = [];
  for (const resource of new Set(resources)) {
    if (await refuses(() => closeClaims.assertAvailable([journal], [resource], undefined))) {
      held.push(resource);
    }
  }

  return {
    effective: isCloseEffective(stage),
    cleanupPending: isCleanupPending(stage),
    status: (plan.kind === 'workspace-close'
      ? projectWorkspaceCloseOperation(journal)
      : projectCloseOperation(journal)
    ).status,
    held,
    workflowReadOnly: await closeInProgress(engine, plan.specId),
    refusesNewClose: await refuses(() =>
      assertNoPendingClose(engine, { kind: 'specification-close', specId: plan.specId }),
    ),
    toBeFinished: (await findPendingClose(engine, plan.specId)) !== undefined,
  };
}

describe('journals of closes from before the pull request', () => {
  it.each(
    recorded.map(({ answers, journal }) => {
      const { plan, stage } = journal as CloseJournal;
      const way = [
        plan.kind,
        plan.gitOff
          ? 'without Git'
          : plan.source.instanceId
            ? 'of a worktree'
            : 'of the main folder',
        ...(plan.integrateToTargetBranch === false ? ['not merged'] : []),
        ...(plan.finishAfterExternalMerge ? ['merged elsewhere'] : []),
      ];

      return [`${stage}, ${way.join(' ')}`, answers, journal] as const;
    }),
  )('reads %s and answers as before', async (_name, answers, stored) => {
    const journal = here(stored);
    await publishCloseJournal(context, journal);

    expect(await listCloseJournals(context)).toEqual([journal]);
    expect(await answersOf(journal)).toEqual(answers);

    await deleteCloseJournal(context, journal.plan.operationId);
  });
});

describe('a Close through a change request', () => {
  it.each<[RequestStage, Partial<Answers>]>([
    ['request-waiting', { effective: false, workflowReadOnly: true, refusesNewClose: true }],
    // Closed, but still bound to the worktree it removes: its files have to stay as they are.
    ['merge-confirmed', { effective: true, workflowReadOnly: true, refusesNewClose: true }],
    ['main-level-initiated', { effective: true, workflowReadOnly: true, refusesNewClose: true }],
    ['binding-rebound', { effective: true, workflowReadOnly: false, refusesNewClose: true }],
  ])(
    'in %s is to be finished and lets nothing change its Specification',
    async (stage, answers) => {
      const journal = requestJournal(context.project, stage);
      await publishCloseJournal(context, journal);

      expect(await answersOf(journal)).toMatchObject({ ...answers, toBeFinished: true });

      await deleteCloseJournal(context, journal.plan.operationId);
    },
  );
});
