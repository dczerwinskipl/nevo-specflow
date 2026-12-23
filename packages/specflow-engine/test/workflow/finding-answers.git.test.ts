// Integration (real project, real Git): more answers to findings (ADR 0040) in one attempt than the
// uncommitted-changes ledger keeps operations per path. They are committed as every other change of the
// run record: with the owner's next commit of the run, together and with nothing else.
import { randomUUID } from 'node:crypto';

import { expect, it } from 'vitest';

import {
  answerFinding,
  applyDocumentChange,
  finishStep,
  listFindings,
  openWorkflow,
  startSpecificationExecution,
  type FinishStepInput,
} from '../../src/testing';
import { LEDGER_MAX_OPERATION_IDS } from '../../src/specs/durable/ledger/model';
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
} from '../support/agent-attempt-project';
import { git } from '../support/git-project';

useAttemptProject('specflow-finding-answers-');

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

  for (let index = 1; index <= count; index += 1) {
    await answerFinding(workflow, {
      subject: spec.subject,
      finding: `F${String(index)}`,
      answer: { kind: 'addressed' },
      actor: owner,
    });
  }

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
  const { findings } = await listFindings(workflow, spec.subject);
  expect(findings.filter(({ answers }) => answers.length === 1)).toHaveLength(count);
}, 600_000);
