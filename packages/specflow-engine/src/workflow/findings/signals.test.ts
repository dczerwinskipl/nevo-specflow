import { beforeAll, describe, expect, it } from 'vitest';

import { abandonRun } from '@nevo/workflow';
import type { FindingEntry } from '@nevo/specflow-contracts/documents';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import type { FindingSignalThresholds, WorkflowDefinition } from '../definitions/model';
import { inspectActions } from '../operations/actions';
import { deriveAttention } from '../operations/attention';
import { decideFinding } from '../operations/decide-finding';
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
import type { FindingDecision } from '../state/finding-decision';
import type { AttemptRecord, WorkflowActor, WorkflowRun } from '../state/model';
import { foldFindings } from './fold';
import type { FindingChange } from './model';
import { runFindings } from './read';
import { describeFindingSignal, findingSignals, placeWithoutLine } from './signals';

const AT = '2026-11-05T10:00:00.000Z';

/** Two steps; `review` can also escalate. */
const definition = (thresholds?: FindingSignalThresholds) =>
  ({
    steps: [
      { id: 'implement', transitions: [{ id: 'done', annotations: {} }] },
      {
        id: 'review',
        transitions: [
          { id: 'fail', annotations: {} },
          { id: 'escalate', annotations: { escalate: true } },
        ],
      },
    ],
    annotations: thresholds ? { findingSignals: thresholds } : {},
  }) as unknown as WorkflowDefinition;

type Entry = readonly [step: 'implement' | 'review', ...changes: FindingChange[]];
const raised = (
  id: string,
  place: string,
  severity: 'blocking' | 'minor' = 'blocking',
): FindingChange => ({ id, change: 'raised', place, severity, text: 'x' });
const addressed = (id: string): FindingChange => ({ id, change: 'addressed', text: 'Done.' });
const disputed = (id: string): FindingChange => ({ id, change: 'disputed', text: 'Wrong.' });
const stillOpen = (id: string): FindingChange => ({ id, change: 'still-open', text: 'No.' });
const verified = (id: string): FindingChange => ({ id, change: 'verified', text: 'Read.' });

/** The attempts of a run, numbered from 1, each with a result in effect. */
const attempts = (...entries: readonly Entry[]): AttemptRecord[] =>
  entries.map(([step, ...findings], index) => ({
    step,
    attempt: index + 1,
    sequence: index + 1,
    startedAt: AT,
    endedAt: AT,
    outcome: {
      kind: 'transition',
      transition: step === 'review' ? 'fail' : 'done',
      artifacts: [],
      hostData: { kind: 'findings', findings },
    },
  }));

const signalsOf = (
  records: readonly AttemptRecord[],
  options: { thresholds?: FindingSignalThresholds; decisions?: readonly FindingDecision[] } = {},
) => {
  const run = { attempts: records };

  return findingSignals(
    definition(options.thresholds),
    run,
    foldFindings(run, options.decisions ?? []),
  );
};

describe('a finding still open after reported fixes', () => {
  const once: readonly Entry[] = [
    ['review', raised('F1', 'a.ts:1')],
    ['implement', addressed('F1')],
    ['review', stillOpen('F1')],
  ];

  it('is signalled after the second one, not the first', () => {
    expect(signalsOf(attempts(...once))).toEqual([]);
    const twice = attempts(...once, ['implement', addressed('F1')], ['review', stillOpen('F1')]);
    expect(signalsOf(twice)).toEqual([
      { kind: 'still-open-after-fixes', step: 'review', findings: ['F1'], rounds: 2 },
    ]);
    // Until the step looked at the second fix, only one failed.
    expect(signalsOf(twice.slice(0, 4))).toEqual([]);
  });

  it('follows the threshold of the definition', () => {
    expect(signalsOf(attempts(...once), { thresholds: { addressedRounds: 1 } })).toMatchObject([
      { kind: 'still-open-after-fixes', rounds: 1 },
    ]);
  });

  it('is over once the finding is closed', () => {
    expect(
      signalsOf(
        attempts(
          ...once,
          ['implement', addressed('F1')],
          ['review', stillOpen('F1')],
          ['implement', addressed('F1')],
          ['review', verified('F1')],
        ),
      ),
    ).toEqual([]);
  });
});

describe('blocking findings at one place', () => {
  const at = (...places: readonly [string, string, string]) =>
    attempts(
      ['review', raised('F1', places[0])],
      ['implement', addressed('F1')],
      ['review', verified('F1'), raised('F2', places[1])],
      ['implement', addressed('F2')],
      ['review', verified('F2'), raised('F3', places[2])],
    );

  it('are signalled in the third round, whatever their lines', () => {
    expect(signalsOf(at('a.ts:1', 'a.ts:20-24', 'a.ts'))).toEqual([
      {
        kind: 'same-place',
        step: 'review',
        findings: ['F1', 'F2', 'F3'],
        rounds: 3,
        place: 'a.ts',
      },
    ]);
  });

  it('are not signalled for independent problems in other places', () => {
    expect(signalsOf(at('a.ts:1', 'b.ts:1', 'c.ts:1'))).toEqual([]);
  });

  it('do not count several of one round, or minor ones', () => {
    expect(
      signalsOf(
        attempts([
          'review',
          raised('F1', 'a.ts:1'),
          raised('F2', 'a.ts:2'),
          raised('F3', 'a.ts:3'),
        ]),
      ),
    ).toEqual([]);
    const minor = at('a.ts:1', 'a.ts:2', 'a.ts:3');
    minor[4] = attempts(['review', verified('F2'), raised('F3', 'a.ts:3', 'minor')])[0]!;
    expect(signalsOf(minor)).toEqual([]);
  });

  it('name the place without its line only', () => {
    expect(
      ['a.ts:1', 'a.ts:1-3', 'a.ts:1:5', 'C:/a.ts', '§ 4: limits'].map(placeWithoutLine),
    ).toEqual(['a.ts', 'a.ts', 'a.ts', 'C:/a.ts', '§ 4: limits']);
  });
});

describe('a round without progress', () => {
  const unanswered: readonly Entry[] = [
    ['review', raised('F1', 'a.ts')],
    ['implement'],
    ['review'],
  ];

  it('is signalled when nothing was closed and nobody answered', () => {
    expect(signalsOf(attempts(...unanswered))).toEqual([
      { kind: 'no-progress', step: 'review', findings: ['F1'], rounds: 1 },
    ]);
    expect(
      signalsOf(attempts(...unanswered), { thresholds: { roundsWithoutProgress: 2 } }),
    ).toEqual([]);
  });

  it('is not one that raised new findings elsewhere which nobody could answer yet', () => {
    // Everything before was closed, by this round or an earlier one.
    const review = attempts(
      ['review', raised('F1', 'a.ts')],
      ['implement', addressed('F1')],
      ['review', verified('F1'), raised('F2', 'b.ts')],
      ['implement', addressed('F2')],
      ['review', verified('F2')],
      ['implement'],
      ['review', raised('F3', 'c.ts'), raised('F4', 'd.ts')],
    );
    expect(signalsOf(review.slice(0, 3))).toEqual([]);
    expect(signalsOf(review)).toEqual([]);
    // The earlier finding was answered and stays open beside the new one.
    expect(
      signalsOf(
        attempts(
          ['review', raised('F1', 'a.ts')],
          ['implement', addressed('F1')],
          ['review', stillOpen('F1'), raised('F2', 'b.ts')],
        ),
      ),
    ).toEqual([]);
  });

  it('is one while only a minor finding is answered or closed', () => {
    const records = attempts(
      ['review', raised('F1', 'a.ts'), raised('F2', 'b.ts', 'minor')],
      ['implement', addressed('F2')],
      ['review', verified('F2')],
    );
    expect(signalsOf(records)).toEqual([
      { kind: 'no-progress', step: 'review', findings: ['F1'], rounds: 1 },
    ]);
  });

  it('is one while a blocking finding is only disputed, however often', () => {
    const records = attempts(
      ['review', raised('F1', 'a.ts')],
      ['implement', disputed('F1')],
      ['review', stillOpen('F1')],
      ['implement', disputed('F1')],
      ['review', stillOpen('F1')],
    );
    expect(signalsOf(records)).toEqual([
      { kind: 'no-progress', step: 'review', findings: ['F1'], rounds: 2 },
    ]);
  });

  it('is not one after a person did the work between and could not answer', () => {
    const byOwner = (index: number, entries: readonly Entry[] = unanswered) => {
      const records = attempts(...entries);
      records[index] = { ...records[index]!, actor: owner };

      return records;
    };

    expect(signalsOf(byOwner(1))).toEqual([]);
    // The owner's own review is a round like any other.
    expect(signalsOf(byOwner(2))).toMatchObject([{ kind: 'no-progress' }]);
    // A person who did say something about findings is judged by it.
    expect(
      signalsOf(byOwner(1, [unanswered[0]!, ['implement', disputed('F1')], ['review']])),
    ).toMatchObject([{ kind: 'no-progress' }]);
    // The same for an answer they saved before they finished.
    const saved = byOwner(1, [
      ['review', raised('F1', 'a.ts'), raised('F2', 'b.ts', 'minor')],
      ['implement'],
      ['review'],
    ]);
    expect(signalsOf(saved)).toEqual([]);
    const mark = { finding: 'F2', kind: 'addressed', at: AT, actor: owner } as const;
    saved[1] = { ...saved[1]!, hostData: { kind: 'finding-progress', marks: [mark] } };
    expect(signalsOf(saved)).toMatchObject([{ kind: 'no-progress' }]);
    // An earlier round by hand ends the count, not the signal of the later one.
    expect(signalsOf(byOwner(1, [...unanswered, ['implement'], ['review']]))).toEqual([
      { kind: 'no-progress', step: 'review', findings: ['F1'], rounds: 1 },
    ]);
  });

  it('is one after a dispute, also when a person finished an unrelated step between', () => {
    const rounds: Entry[] = [['review', raised('F1', 'a.ts')]];
    for (let round = 0; round < 3; round += 1) {
      rounds.push(['implement', disputed('F1')], ['implement'], ['review', stillOpen('F1')]);
    }

    const records = attempts(...rounds).map((record, index) =>
      index % 3 === 2 ? { ...record, actor: owner } : record,
    );
    expect(signalsOf(records)).toEqual([
      { kind: 'no-progress', step: 'review', findings: ['F1'], rounds: 3 },
    ]);
  });

  it('is over with an answer or a decision of the owner after it', () => {
    expect(signalsOf(attempts(...unanswered, ['implement', addressed('F1')]))).toEqual([]);
    const both = attempts(
      ['review', raised('F1', 'a.ts'), raised('F2', 'b.ts')],
      ['implement'],
      ['review'],
    );
    expect(signalsOf(both)).toMatchObject([{ kind: 'no-progress', findings: ['F1', 'F2'] }]);
    const decision: FindingDecision = {
      finding: 'F1',
      state: 'risk-accepted',
      reason: 'Later.',
      actor: owner,
      at: AT,
      after: 3,
    };
    expect(signalsOf(both, { decisions: [decision] })).toEqual([]);
  });

  it('takes a decision made while a round was in progress as part of that round', () => {
    // The owner decides F1 during round 3; round 5 closes nothing and nobody answers F2.
    const records = attempts(
      ['review', raised('F1', 'a.ts'), raised('F2', 'b.ts')],
      ['implement'],
      ['review'],
      ['implement'],
      ['review'],
    );
    const decision: FindingDecision = {
      finding: 'F1',
      state: 'risk-accepted',
      reason: 'Later.',
      actor: owner,
      at: AT,
      after: 2,
      during: true,
    };
    expect(signalsOf(records.slice(0, 3), { decisions: [decision] })).toEqual([]);
    expect(signalsOf(records, { decisions: [decision] })).toEqual([
      { kind: 'no-progress', step: 'review', findings: ['F2'], rounds: 1 },
    ]);
  });

  it.each<[string, Partial<AttemptRecord>]>([
    ['interrupted', { outcome: { kind: 'interrupted' } }],
    [
      'rejected by the owner',
      {
        confirmation: { state: 'rejected', at: AT, actor: owner, feedback: 'No.' },
      },
    ],
    [
      'escalating',
      {
        outcome: { kind: 'transition', transition: 'escalate', artifacts: [] },
      },
    ],
  ])('is not an attempt that was %s', (_name, end) => {
    const records = attempts(...unanswered);
    records[2] = { ...records[2]!, ...end };
    expect(signalsOf(records)).toEqual([]);
  });
});

describe('the signals of a Task run', () => {
  let catalogue: ExecutionCatalogue;
  const API = task('api');
  const codex = agent('codex', 'session-r');
  const finding = (line: number): FindingEntry => ({
    place: `src/a.ts:${String(line)}`,
    severity: 'blocking',
    text: 'Wrong.',
  });

  beforeAll(async () => {
    catalogue = await seedExecutionCatalogue();
  });

  it('are one attention item of the run beside its workflow item, and refuse nothing', async () => {
    const dependencies = memoryDependencies(catalogue);
    await specificationWithTasks(dependencies);
    const review = (findings: readonly FindingEntry[]) =>
      work(dependencies, API, { result: 'fail', feedback: 'See them.', findings }, codex);
    const itemsOf = async () =>
      deriveAttention(catalogue, await dependencies.store.read(SPEC)).filter(
        (item) => item.reason === 'findings-repeat',
      );
    await work(dependencies, API, { result: 'done' }, claude);
    await review([finding(1), finding(2)]);
    expect(await itemsOf()).toEqual([]);
    await work(dependencies, API, { result: 'done' }, claude);
    await review([]);
    await work(dependencies, API, { result: 'done' }, claude);
    await review([finding(3)]);
    await work(dependencies, API, { result: 'done' }, claude);
    await review([finding(4)]);

    const items = await itemsOf();
    expect(items).toMatchObject([
      {
        subject: { kind: 'task', taskId: 'api' },
        step: 'review',
        actor: 'owner',
        action: 'review-findings',
        findingSignals: [
          { kind: 'same-place', findings: ['F1', 'F2', 'F3', 'F4'], rounds: 3 },
          { kind: 'no-progress', findings: ['F1', 'F2', 'F3'], rounds: 3 },
        ],
      },
    ]);
    for (const signal of items[0]!.findingSignals!) {
      expect(items[0]!.message).toContain(describeFindingSignal(signal));
    }

    // The projection carries them with the findings; its own `attention` stays the workflow item's.
    const projection = await inspectActions(dependencies, API);
    expect(projection.findings?.signals).toHaveLength(2);
    expect(projection.attention?.reason).not.toBe('findings-repeat');
    expect(projection.position).toMatchObject({
      kind: 'ready',
      next: { step: { id: 'implement' } },
    });

    // The next step still starts, and settling the findings ends the item.
    for (const id of ['F1', 'F2', 'F3', 'F4']) {
      await decideFinding(dependencies, {
        subject: API,
        finding: id,
        state: 'rejected',
        reason: 'Out of scope.',
        actor: owner,
      });
    }

    expect(await itemsOf()).toEqual([]);
    await work(dependencies, API, { result: 'done' }, claude);
  });
});

describe('findings of a result that waits for the owner', () => {
  it('are pending until the run is abandoned, when nobody can confirm them', () => {
    const [record] = attempts(['review', raised('F1', 'a.ts:1')]);
    const waiting = {
      attempts: [{ ...record, confirmation: { state: 'pending' } }],
      returns: [],
      position: { state: 'awaiting-confirmation', step: 'review', attempt: 1 },
    } as unknown as WorkflowRun;
    expect(runFindings(definition(), waiting, [])?.pending).toMatchObject([{ id: 'F1' }]);

    const abandoned = abandonRun<WorkflowActor>(waiting, {
      at: AT,
      actor: owner,
      reason: 'Not needed.',
    });
    expect(runFindings(definition(), abandoned, [])).toBeUndefined();
  });
});
