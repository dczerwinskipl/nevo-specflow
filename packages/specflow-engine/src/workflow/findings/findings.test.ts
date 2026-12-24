import { mkdir, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { FindingEntry } from '@nevo/specflow-contracts/documents';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import { inspectActions } from '../operations/actions';
import { finishStep, type FinishStepInput } from '../operations/finish';
import {
  agent,
  claude,
  memoryDependencies,
  owner,
  seedExecutionCatalogue,
  SPEC,
  specificationWithTasks,
  task,
  work,
} from '../operations/operations.test-support';
import type { WorkflowDependencies } from '../operations/loaded-execution';
import { returnToStep } from '../operations/return';
import { startTaskExecution } from '../operations/start';
import type { AttemptRecord, WorkflowActor } from '../state/model';
import { createFilesystemWorkflowStore } from '../state/filesystem-store';
import { decideFinding, listFindings } from '../operations/decide-finding';
import { foldFindings, nextFindingNumber } from './fold';
import type { FindingChange } from './model';

/**
 * The findings of a Task run (`implement` → `review`): raised, answered and closed by the finishes
 * of its steps and by the owner.
 */

let catalogue: ExecutionCatalogue;
const API = task('api');
const codex = agent('codex', 'session-r');
const folders: string[] = [];

beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
});

afterEach(async () => {
  for (const folder of folders.splice(0)) {
    await rm(folder, { recursive: true, force: true });
  }
});

async function filesystemDependencies(): Promise<WorkflowDependencies & { root: string }> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'workflow-findings-')));
  folders.push(root);
  await mkdir(join(root, 'state'));

  return {
    ...memoryDependencies(catalogue),
    root,
    store: createFilesystemWorkflowStore({
      stateRoot: join(root, 'state'),
      specificationDirectory: async (specId) => {
        const directory = join(root, 'specs', specId);
        await mkdir(directory, { recursive: true });

        return directory;
      },
    }),
  };
}

const A: FindingEntry = { place: 'src/a.ts:12', severity: 'blocking', text: 'The check is gone.' };
const B: FindingEntry = { place: 'src/b.ts:3', severity: 'blocking', text: 'No test covers it.' };
const NIT: FindingEntry = { place: 'src/c.ts', severity: 'minor', text: 'The name misleads.' };

const implement = (
  dependencies: WorkflowDependencies,
  findings?: readonly FindingEntry[],
  actor: WorkflowActor = claude,
) => work(dependencies, API, { result: 'done', ...(findings ? { findings } : {}) }, actor);
const review = (
  dependencies: WorkflowDependencies,
  result: 'pass' | 'fail' | 'needs-spec-change',
  findings?: readonly FindingEntry[],
  actor: WorkflowActor = codex,
) =>
  work(
    dependencies,
    API,
    {
      result,
      ...(result === 'pass' ? {} : { feedback: 'See the findings.' }),
      ...(findings ? { findings } : {}),
    },
    actor,
  );

/** The first review raised A, B and a minor finding (F1, F2, F3). */
async function reviewed(dependencies: WorkflowDependencies = memoryDependencies(catalogue)) {
  await specificationWithTasks(dependencies);
  await implement(dependencies);
  await review(dependencies, 'fail', [A, B, NIT]);

  return dependencies;
}

const stateOf = async (dependencies: WorkflowDependencies) =>
  Object.fromEntries(
    (await listFindings(dependencies, API)).findings.map((finding) => [finding.id, finding.state]),
  );

/** Start the next step and finish it, as `work`, without the finish: its attempt stays active. */
async function started(dependencies: WorkflowDependencies, actor: WorkflowActor) {
  const result = await startTaskExecution(dependencies, { specId: SPEC, taskId: 'api', actor });
  if (result.kind === 'terminal') {
    throw new Error('Nothing to start.');
  }

  return result.context;
}

describe('the findings of a run', () => {
  it.each(['memory', 'filesystem'])(
    'keep a point the second review forgot open for the third implementation (%s store)',
    async (kind) => {
      const dependencies = await reviewed(
        kind === 'memory' ? memoryDependencies(catalogue) : await filesystemDependencies(),
      );
      await implement(dependencies, [
        { id: 'F1', addressed: 'The check is back.' },
        { id: 'F2', disputed: 'The contract test covers it.' },
      ]);
      // It says nothing about F2 and F3.
      await review(dependencies, 'fail', [
        { id: 'F1', 'still-open': 'The retry path misses it.' },
        { place: 'src/d.ts:9', severity: 'blocking', text: 'The error is swallowed.' },
      ]);

      const context = await started(dependencies, claude);
      expect(context.findings?.open.map((finding) => finding.id)).toEqual(['F1', 'F2', 'F4', 'F3']);
      expect(context.findings?.open[0]).toMatchObject({
        text: 'The check is gone.',
        step: 'review',
        attempt: 1,
        answers: [{ kind: 'addressed', text: 'The check is back.', step: 'implement', attempt: 2 }],
        remarks: [{ text: 'The retry path misses it.', attempt: 2 }],
      });
      expect(context.findings?.raisedHere).toBeUndefined();
      expect((await inspectActions(dependencies, API)).findings).toMatchObject({
        closed: { verified: 0, rejected: 0, 'risk-accepted': 0 },
      });
    },
  );

  it('refuse a pass while a blocking one the step raised is open, until each is settled', async () => {
    const dependencies = await reviewed();
    // The author may finish without an answer; the finding is then shown without one.
    await implement(dependencies);
    const context = await started(dependencies, codex);
    expect(context.findings).toMatchObject({ raisedHere: true });
    const finish = (input: FinishStepInput['input']) =>
      finishStep(dependencies, {
        subject: API,
        step: 'review',
        attempt: 2,
        input: { result: 'pass', ...input },
        actor: codex,
      });

    await expect(finish({})).rejects.toMatchObject({
      code: 'WORKFLOW_FINDINGS_OPEN',
      message: expect.stringMatching(
        /F1 \(src\/a\.ts:12\), F2 \(src\/b\.ts:3\).*owner accepts/su,
      ) as unknown,
    });
    // Nothing of a refused finish is applied, not even the entries that hold.
    await expect(finish({ findings: [{ id: 'F1', verified: 'Read.' }] })).rejects.toMatchObject({
      message: expect.not.stringContaining('F1') as unknown,
    });
    await expect(
      finish({
        findings: [
          { id: 'F1', verified: 'Read.' },
          { id: 'F2', rejected: 'The contract test covers it.' },
          A,
        ],
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('a new one (src/a.ts:12)') as unknown,
    });
    expect(await stateOf(dependencies)).toEqual({ F1: 'open', F2: 'open', F3: 'open' });

    // The owner accepts F2 while the attempt is active; the attempt verifies F1; the minor one stays.
    await decideFinding(dependencies, {
      subject: API,
      finding: 'F2',
      state: 'risk-accepted',
      reason: 'Covered next month.',
      actor: owner,
    });
    await expect(
      finish({ findings: [{ id: 'F1', verified: 'Read the change.' }] }),
    ).resolves.toMatchObject({ position: { state: 'terminal' } });
    expect(await stateOf(dependencies)).toEqual({
      F1: 'verified',
      F2: 'risk-accepted',
      F3: 'open',
    });
  });

  it('never decide the result once all are closed: the step still sends the work back', async () => {
    const dependencies = await reviewed();
    await implement(dependencies);
    await review(dependencies, 'fail', [
      { id: 'F1', verified: 'Read.' },
      { id: 'F2', verified: 'Ran the test.' },
      { id: 'F3', verified: 'Renamed.' },
    ]);
    // No finding is open, and nothing chose or preferred the passing result.
    expect((await inspectActions(dependencies, API)).position).toMatchObject({
      kind: 'ready',
      next: { step: { id: 'implement' } },
    });

    await implement(dependencies);
    // A new problem outside the corrections, of either severity, whatever is open.
    await review(dependencies, 'fail', [
      { place: 'src/other.ts:1', severity: 'minor', text: 'A stale comment.' },
      { place: 'src/api.ts:7', severity: 'blocking', text: 'The contract changed.' },
    ]);
    expect(await stateOf(dependencies)).toMatchObject({ F4: 'open', F5: 'open' });
  });

  it('show the owner which results the open findings hold back', async () => {
    const dependencies = await reviewed();
    await implement(dependencies);
    await started(dependencies, owner);
    const { finish } = (await inspectActions(dependencies, API)).actions;
    expect(finish?.transitions).toMatchObject([
      { result: 'pass', unavailable: 'findings-open', openFindings: ['F1', 'F2'] },
      { result: 'fail' },
      { result: 'needs-spec-change' },
    ]);
    expect(finish?.transitions[1]).not.toHaveProperty('openFindings');

    // The owner's own finish settles them.
    await finishStep(dependencies, {
      subject: API,
      step: 'review',
      attempt: 2,
      input: {
        result: 'pass',
        findings: [
          { id: 'F1', 'risk-accepted': 'Known.' },
          { id: 'F2', rejected: 'Not needed.' },
        ],
      },
      actor: owner,
    });
    expect(await stateOf(dependencies)).toMatchObject({ F1: 'risk-accepted', F2: 'rejected' });
  });

  it('never refuse a result that escalates or sends the work back', async () => {
    const dependencies = await reviewed();
    await implement(dependencies);
    await expect(review(dependencies, 'needs-spec-change')).resolves.toMatchObject({
      transition: 'escalated',
    });
  });

  it.each<[string, readonly FindingEntry[], string, RegExp]>([
    [
      'the author verifies',
      [{ id: 'F1', verified: 'Done.' }],
      'WORKFLOW_INPUT_INVALID',
      /entry 1 \(F1\).*addressed or disputed/su,
    ],
    [
      'the author rejects',
      [{ id: 'F1', rejected: 'No.' }],
      'WORKFLOW_INPUT_INVALID',
      /only the step "review"/u,
    ],
    [
      'the author keeps it open',
      [{ id: 'F1', 'still-open': 'No.' }],
      'WORKFLOW_INPUT_INVALID',
      /only the step "review"/u,
    ],
    [
      'an agent accepts the risk',
      [{ id: 'F1', 'risk-accepted': 'Fine.' }],
      'WORKFLOW_OWNER_DECISION_REQUIRED',
      /only the owner/u,
    ],
    [
      'an unknown id',
      [A, { id: 'F9', addressed: 'Done.' }],
      'WORKFLOW_INPUT_INVALID',
      /entry 2 \(F9\).*Open: F1, F2, F3/su,
    ],
    [
      'a second change',
      [
        { id: 'F1', addressed: 'Done.' },
        { id: 'F1', disputed: 'No.' },
      ],
      'WORKFLOW_INPUT_INVALID',
      /entry 2 \(F1\).*second time/su,
    ],
    [
      'two changes in one entry',
      [{ id: 'F1', addressed: 'Done.', disputed: 'No.' }],
      'WORKFLOW_INPUT_INVALID',
      /exactly one/u,
    ],
    [
      'a new finding without a place',
      [{ severity: 'minor', text: 'x' }],
      'WORKFLOW_INPUT_INVALID',
      /entry 1 .*place/u,
    ],
    ['a place of two lines', [{ ...A, place: 'a\nb' }], 'WORKFLOW_INPUT_INVALID', /one line/u],
    [
      'a change without an id',
      [{ addressed: 'Done.' }],
      'WORKFLOW_INPUT_INVALID',
      /without the id/u,
    ],
  ])('refuse the whole finish when %s', async (_name, findings, code, message) => {
    const dependencies = await reviewed();
    await expect(implement(dependencies, findings)).rejects.toMatchObject({
      code,
      message: expect.stringMatching(message) as unknown,
    });
    const { findings: after } = await listFindings(dependencies, API);
    expect(after).toHaveLength(3);
    expect(after.every((finding) => finding.answers.length === 0)).toBe(true);
  });

  it('name a bounded number of open findings when an id is unknown', async () => {
    const dependencies = await reviewed();
    await implement(dependencies);
    await review(
      dependencies,
      'fail',
      Array.from({ length: 10 }, () => A),
    );
    await expect(
      implement(dependencies, [{ id: 'F99', addressed: 'Done.' }]),
    ).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
      message: expect.stringMatching(/Open: F1(, F\d+){9} and 3 more\. /u) as unknown,
    });
  });

  it.each<[string, unknown, RegExp]>([
    ['no list', { id: 'F1' }, /findings must be a list of entries/u],
    ['an entry that is a text', ['F1'], /^Finding entry 1 must be fields/u],
    [
      'a wrong severity',
      [A, { ...B, severity: 'major' }],
      /^Finding entry 2 is not valid: "severity" must be one of blocking, minor\.$/u,
    ],
    [
      'a change that is no text',
      [{ id: 'F2', verified: true }],
      /^Finding entry 1 \(F2\) is not valid: "verified" must be a text of 1 to 4000 characters\.$/u,
    ],
    ['a wrong id', [{ id: '2', verified: 'Read.' }], /"id" must be the id of a finding/u],
    [
      'an unknown field',
      [{ id: 'F1', fixed: 'Yes.' }],
      /does not know "fixed" \(allowed: id, place/u,
    ],
    [
      'a field name that is no plain text',
      [{ ['x"\u202e\n'.padEnd(500, 'y')]: 'secret value' }],
      /does not know "x\\u\{22\}\\u\{202e\}\\u\{a\}y+…" \(/u,
    ],
  ])('name the entry and the field of the wrong shape: %s', async (_name, findings, message) => {
    const dependencies = await reviewed();
    const refused = implement(dependencies, findings as readonly FindingEntry[]);
    await expect(refused).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
      message: expect.stringMatching(message) as unknown,
    });
    await expect(refused).rejects.not.toThrow(/secret value|.{600}/u);
  });

  it('let the raising step only judge its findings, and never one closed before', async () => {
    const dependencies = await reviewed();
    await implement(dependencies);
    await expect(
      review(dependencies, 'fail', [{ id: 'F1', addressed: 'Fixed it.' }]),
    ).rejects.toMatchObject({
      message: expect.stringContaining('verified, rejected or still-open') as unknown,
    });
    await finishStep(dependencies, {
      subject: API,
      step: 'review',
      attempt: 2,
      input: { result: 'fail', feedback: 'More.', findings: [{ id: 'F1', verified: 'Read.' }] },
      actor: codex,
    });
    await expect(
      implement(dependencies, [{ id: 'F1', addressed: 'Again.' }]),
    ).rejects.toMatchObject({ message: expect.stringContaining('verified already') as unknown });
  });

  it('can all be settled in one passing finish, however many there are', async () => {
    const dependencies = await filesystemDependencies();
    await specificationWithTasks(dependencies);
    await implement(dependencies);
    await review(
      dependencies,
      'fail',
      Array.from({ length: 300 }, () => A),
    );
    await implement(dependencies);
    await review(
      dependencies,
      'pass',
      Array.from({ length: 300 }, (_, index) => ({ id: `F${String(index + 1)}`, verified: 'Ok.' })),
    );

    const { findings } = await listFindings(dependencies, API);
    expect(findings).toHaveLength(300);
    expect(new Set(findings.map(({ state }) => state))).toEqual(new Set(['verified']));
  });

  it('are bounded by their total size, and the refusal says what to shorten', async () => {
    const dependencies = await reviewed();
    const entry = { ...A, text: 'x'.repeat(4000) };
    const refused = implement(
      dependencies,
      Array.from({ length: 200 }, () => entry),
    );
    await expect(refused).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
      message: expect.stringMatching(
        /take 79\d KiB; one finish carries at most 512 KiB\. Shorten their texts and keep every entry/u,
      ) as unknown,
    });
  });

  it('are unchanged by an attempt that ends without a result', async () => {
    const dependencies = await reviewed();
    await started(dependencies, claude);
    await returnToStep(dependencies, {
      subject: API,
      step: 'implement',
      feedback: 'Again.',
      actor: owner,
    });
    expect(await stateOf(dependencies)).toEqual({ F1: 'open', F2: 'open', F3: 'open' });
  });

  it('never number a new finding like one of a result that was rejected', () => {
    const at = '2026-11-05T10:00:00.000Z';
    const raised = (id: string): FindingChange => ({
      id,
      change: 'raised',
      place: 'a.md',
      severity: 'minor',
      text: 'x',
    });
    const record = (sequence: number, findings: FindingChange[]): AttemptRecord => ({
      step: 'review',
      attempt: sequence,
      sequence,
      startedAt: at,
      endedAt: at,
      outcome: {
        kind: 'transition',
        transition: 'changes-requested',
        artifacts: [],
        hostData: { kind: 'findings', findings },
      },
    });
    const run = {
      attempts: [
        record(1, [raised('F1')]),
        {
          ...record(2, [raised('F2'), { id: 'F1', change: 'verified' as const, text: 'Read.' }]),
          confirmation: { state: 'rejected' as const, at, actor: owner, feedback: 'No.' },
        },
      ],
    };
    expect(foldFindings(run, [])).toMatchObject([{ id: 'F1', state: 'open' }]);
    expect(nextFindingNumber(run, [])).toBe(3);
  });
});

describe('a result confirmed after the owner decided the finding', () => {
  const at = '2026-11-05T10:00:00.000Z';
  const record = (
    sequence: number,
    step: string,
    findings: readonly FindingChange[],
    confirmation?: AttemptRecord['confirmation'],
  ): AttemptRecord => ({
    step,
    attempt: sequence,
    sequence,
    startedAt: at,
    endedAt: at,
    outcome: {
      kind: 'transition',
      transition: 'done',
      artifacts: [],
      hostData: { kind: 'findings', findings },
    },
    ...(confirmation ? { confirmation } : {}),
  });

  it.each(['still-open', 'verified', 'addressed'] as const)('adds no `%s` to it', (change) => {
    const attempts = [
      record(1, 'review', [
        { id: 'F1', change: 'raised', place: 'a.md', severity: 'minor', text: 'x' },
      ]),
      record(
        2,
        change === 'addressed' ? 'implement' : 'review',
        [{ id: 'F1', change, text: 'y' }],
        {
          state: 'confirmed',
          at,
          actor: owner,
        },
      ),
    ];
    const decision = {
      finding: 'F1',
      state: 'risk-accepted',
      reason: 'Known.',
      at,
      actor: owner,
      after: 1,
      during: true,
    } as const;

    expect(foldFindings({ attempts }, [decision])).toMatchObject([
      { state: 'risk-accepted', answers: [], remarks: [], closed: { reason: 'Known.' } },
    ]);
  });
});

describe("the owner's decision outside a finish", () => {
  const decide = (
    dependencies: WorkflowDependencies,
    input: Partial<Parameters<typeof decideFinding>[1]> = {},
  ) =>
    decideFinding(dependencies, {
      subject: API,
      finding: 'F1',
      state: 'rejected',
      reason: 'Out of scope.',
      actor: owner,
      ...input,
    });

  it('is one file beside the history that leaves the run as it is, and is replayed', async () => {
    const dependencies = await filesystemDependencies();
    await reviewed(dependencies);
    await started(dependencies, claude);
    const before = (await dependencies.store.read(SPEC)).runs.map((run) => run.revision);
    await expect(decide(dependencies)).resolves.toMatchObject({
      finding: { id: 'F1', state: 'rejected', closed: { by: { kind: 'owner' } } },
    });
    await expect(decide(dependencies)).resolves.toMatchObject({ replayed: true });

    const history = join(dependencies.root, 'specs', SPEC, '.execution', 'history', 'tasks', 'api');
    expect(await readdir(history)).toEqual([
      '000001.yaml',
      '000002.yaml',
      'F1.decision.yaml',
      'workflow.yaml',
    ]);
    expect(await readFile(join(history, 'F1.decision.yaml'), 'utf8')).toMatch(
      /after: 2\nduring: true/u,
    );
    const { runs } = await dependencies.store.read(SPEC);
    expect(runs.map((run) => run.revision)).toEqual(before);

    // The attempt that was active may still answer it: the owner's decision stands.
    await finishStep(dependencies, {
      subject: API,
      step: 'implement',
      attempt: 2,
      input: { result: 'done', findings: [{ id: 'F1', addressed: 'Fixed.' }] },
      actor: claude,
    });
    expect(await stateOf(dependencies)).toMatchObject({ F1: 'rejected' });
  });

  it.each(['addressed', 'still-open'] as const)(
    'closes the finding for the attempt in progress: its `%s` adds nothing to it',
    async (change) => {
      const dependencies = await reviewed();
      if (change === 'still-open') {
        await implement(dependencies);
      }

      await started(dependencies, change === 'addressed' ? claude : codex);
      await decide(dependencies, { state: 'risk-accepted', reason: 'Known.' });
      await finishStep(dependencies, {
        subject: API,
        step: change === 'addressed' ? 'implement' : 'review',
        attempt: 2,
        input: {
          ...(change === 'addressed' ? { result: 'done' } : { result: 'fail', feedback: 'More.' }),
          findings: [
            { id: 'F1', [change]: 'Late.' },
            { id: 'F2', [change]: 'In time.' },
          ],
        },
        actor: change === 'addressed' ? claude : codex,
      });

      const [first, second] = (await listFindings(dependencies, API)).findings;
      expect(first).toMatchObject({
        state: 'risk-accepted',
        answers: [],
        remarks: [],
        closed: { reason: 'Known.', by: { kind: 'owner', after: change === 'addressed' ? 2 : 3 } },
      });
      expect([...second!.answers, ...second!.remarks]).toMatchObject([{ text: 'In time.' }]);
    },
  );

  it('refuses an agent, a missing reason, a closed or unknown finding and an ended run', async () => {
    const dependencies = await reviewed();
    await expect(decide(dependencies, { actor: codex as never })).rejects.toMatchObject({
      code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED',
    });
    await expect(decide(dependencies, { reason: ' ' })).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
    });
    await expect(decide(dependencies, { finding: 'F9' })).rejects.toMatchObject({
      code: 'WORKFLOW_SUBJECT_NOT_FOUND',
    });
    await decide(dependencies);
    await expect(decide(dependencies, { state: 'risk-accepted' })).rejects.toMatchObject({
      code: 'WORKFLOW_FINDING_STATE_INVALID',
    });
    await decide(dependencies, { finding: 'F2' });
    await implement(dependencies);
    await review(dependencies, 'pass');
    await expect(decide(dependencies, { finding: 'F3' })).rejects.toMatchObject({
      code: 'WORKFLOW_POSITION_INVALID',
    });
  });
});
