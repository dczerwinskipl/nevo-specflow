// Integration (real project, real Git): more answers to findings (ADR 0040) in one attempt than the
// uncommitted-changes ledger keeps operations per path. They are committed as every other change of the
// run record: with the owner's next commit of the run, together and with nothing else. One ledger entry
// then stands for several saves (ADR 0018, decision 8): no answer, author or time is lost by that, and a
// save interrupted around its record is finished as any other change.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import {
  answerFinding,
  applyDocumentChange,
  finishStep,
  listFindings,
  openWorkflow,
  startSpecificationExecution,
  type AnswerFindingInput,
  type FinishStepInput,
} from '../../src/testing';
import { readLedgerRecord } from '../../src/specs/durable';
import { LEDGER_MAX_OPERATION_IDS } from '../../src/specs/durable/ledger/model';
import { admitExecutionStateChange } from '../../src/specs/documents/api';
import {
  createFilesystemWorkflowStoreForTest,
  type RecordHooks,
} from '../../src/workflow/state/filesystem-store';
import {
  autoCommitDocuments,
  commitsSince,
  dirty,
  engine,
  filesOf,
  newSpecification,
  owner,
  ownerStep,
  root,
  useAttemptProject,
  type Spec,
} from '../support/agent-attempt-project';
import { git } from '../support/git-project';

useAttemptProject('specflow-finding-answers-');

/** The project's own execution store that stops at a point around the ledger record of a change. */
async function stoppingAt(point: keyof RecordHooks, spec: Spec) {
  return {
    ...(await openWorkflow(engine)),
    store: createFilesystemWorkflowStoreForTest(
      {
        stateRoot: engine.context.project.stateRoot,
        specificationDirectory: () => Promise.resolve(join(root, spec.directory)),
        commits: {
          admit: (specId, paths, operationId) =>
            admitExecutionStateChange(engine, specId, paths, operationId),
        },
      },
      () => Promise.resolve(),
      { [point]: () => Promise.reject(new Error('stopped')) },
    ),
  };
}

it('commits more saved answers than the ledger keeps operations per path with the finish', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Many answers');
  const count = LEDGER_MAX_OPERATION_IDS + 10;
  await ownerStep(spec, {
    findings: Array.from({ length: count }, (_, index) => ({
      place: `overview.md:${String(index + 1)}`,
      severity: 'minor' as const,
      text: 'Reword it.',
    })),
  } satisfies FinishStepInput['input']);
  const head = git(root, 'rev-parse', 'HEAD');
  // Another uncommitted change of the owner's: the commit of the finish must not take it.
  await applyDocumentChange(engine, spec.specId, randomUUID(), {
    action: 'create',
    documents: [{ path: 'notes.md', content: 'Notes.\n' }],
    folders: [],
  });

  const workflow = await openWorkflow(engine);
  const started = await startSpecificationExecution(workflow, {
    specId: spec.specId,
    archetype: spec.archetype,
    actor: owner,
  });
  if (started.kind === 'terminal') {
    throw new Error('Nothing to start.');
  }

  const saveOf = (index: number): AnswerFindingInput => ({
    subject: spec.subject,
    finding: `F${String(index)}`,
    answer: { kind: 'addressed', text: `Reworded ${String(index)}.` },
    actor: owner,
  });
  // Two saves stop once an entry stands for others: before the ledger names them, and after.
  const stops = new Map<number, keyof RecordHooks>([
    [count - 5, 'beforeRecord'],
    [count - 2, 'afterRecord'],
  ]);
  for (let index = 1; index <= count; index += 1) {
    const point = stops.get(index);
    if (point !== undefined) {
      await expect(answerFinding(await stoppingAt(point, spec), saveOf(index))).rejects.toThrow(
        'stopped',
      );
    }

    // The person repeats an interrupted save; it is finished, not saved a second time.
    await answerFinding(workflow, saveOf(index));
  }

  const ledger = await readLedgerRecord(engine.context, engine.workspace.workspaceId, {
    kind: 'specification',
    id: spec.specId,
  });
  const entry = ledger?.entries.find(({ path }) => path.endsWith('.execution/specification.yaml'));
  expect(entry?.operationIds).toHaveLength(LEDGER_MAX_OPERATION_IDS);
  expect(new Set(entry?.operationIds).size).toBe(LEDGER_MAX_OPERATION_IDS);
  // Nothing is forgotten, so a commit of chosen files stays possible.
  expect(entry?.operationCount).toBe(LEDGER_MAX_OPERATION_IDS);
  const answers = async () =>
    (await listFindings(await openWorkflow(engine), spec.subject)).findings.map(
      ({ answers }) => answers,
    );
  const saved = await answers();
  expect(saved).toEqual(
    Array.from({ length: count }, (_, index) => [
      expect.objectContaining({
        kind: 'addressed',
        text: `Reworded ${String(index + 1)}.`,
        actor: owner,
      }) as unknown,
    ]),
  );
  const times = saved.map(([answer]) => Date.parse(answer!.at));
  expect(times).toEqual([...times].sort((left, right) => left - right));

  // Saved, not committed one by one.
  expect(commitsSince(head)).toEqual([]);
  const finished = await finishStep(workflow, {
    subject: spec.subject,
    step: started.context.step.id,
    attempt: started.context.attempt,
    input: {},
    actor: owner,
  });

  expect(finished.postActions).toMatchObject([
    { action: 'commit-execution-state', status: 'completed' },
  ]);
  const [commit, ...others] = commitsSince(head);
  expect(others).toEqual([]);
  expect(filesOf(commit!)).toEqual([
    `${spec.directory}/.execution/history/specification/000002.yaml`,
    `${spec.directory}/.execution/specification.yaml`,
  ]);
  expect(dirty()).toEqual([`${spec.directory}/notes.md`]);
  // The commit holds every answer with its author and time, and a later one is added after it.
  expect(await answers()).toEqual(saved);
  const committed = git(
    root,
    'show',
    `HEAD:${spec.directory}/.execution/history/specification/000002.yaml`,
  );
  for (const [answer] of saved) {
    expect(committed).toContain(answer!.text);
    expect(committed).toContain(answer!.at);
  }

  await startSpecificationExecution(workflow, {
    specId: spec.specId,
    archetype: spec.archetype,
    actor: owner,
  });
  const doubt = { kind: 'disputed', text: 'It reads well.' } as const;
  await answerFinding(workflow, { ...saveOf(1), answer: doubt });
  expect((await answers())[0]).toEqual([...saved[0]!, expect.objectContaining(doubt) as unknown]);
}, 600_000);
