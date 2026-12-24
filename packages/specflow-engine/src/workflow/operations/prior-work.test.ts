import { describe, expect, it } from 'vitest';

import { canonicalJson, type ReturnRecord } from '@nevo/workflow';

import { sha256Hex } from '../../hash';
import type { AttemptRecord, ExecutionTask, WorkflowActor, WorkflowRun } from '../state/model';
import { attemptCommitOf, withAttemptCommits } from '../agent/context/attempt-commits';
import type { AgentAttemptJournal } from '../agent/journal/model';
import type { UnrecordedFinding } from '../findings/model';
import {
  compilePriorWork,
  PRIOR_WORK_BRIEF_LIMITS,
  type PriorAttemptCommit,
  type PriorWorkInput,
} from './prior-work';
import type { StepContext } from './step-context';

const agent = (model = 'opus'): WorkflowActor => ({
  class: 'agent',
  details: { provider: 'claude', model, sessionId: 's' },
});
const owner: WorkflowActor = { class: 'human', details: { actorId: 'owner', trust: 'local' } };
const catalogue = { workflow: () => undefined };

/** A run built record by record, each with the next sequence. */
function history() {
  const attempts: AttemptRecord[] = [];
  const returns: ReturnRecord[] = [];
  let sequence = 0;
  const builder = {
    /** A finished attempt; an agent's records the journal id `<step>-<n>`. */
    finish(
      step: string,
      actor: WorkflowActor | undefined,
      transition: string,
      feedback?: string,
      extra: Partial<AttemptRecord> = {},
    ) {
      const attempt = attempts.filter((record) => record.step === step).length + 1;
      attempts.push({
        step,
        attempt,
        sequence: (sequence += 1),
        startedAt: 't',
        endedAt: 't',
        ...(actor ? { actor } : {}),
        ...(actor?.class === 'agent'
          ? {
              hostData: {
                kind: 'agent-attempt',
                attemptId: `${step}-${String(attempt)}`,
                workspaceId: 'w',
              },
            }
          : {}),
        outcome: {
          kind: 'transition',
          transition,
          result: transition,
          ...(feedback !== undefined ? { feedback } : {}),
          artifacts: [],
        },
        ...extra,
      });

      return builder;
    },
    /** An attempt the owner's return ended while it was active. */
    returned(step: string, actor: WorkflowActor, to: string, feedback: string) {
      const attempt = attempts.filter((record) => record.step === step).length + 1;
      attempts.push({
        step,
        attempt,
        sequence: (sequence += 1),
        startedAt: 't',
        endedAt: 't',
        actor,
        outcome: { kind: 'returned', to, feedback },
      });

      return builder;
    },
    /** An attempt that ended without a transition (`interrupted`, `taken-over`). */
    ended(step: string, actor: WorkflowActor, kind: 'interrupted' | 'taken-over') {
      const attempt = attempts.filter((record) => record.step === step).length + 1;
      attempts.push({
        step,
        attempt,
        sequence: (sequence += 1),
        startedAt: 't',
        endedAt: `t-${String(attempt)}`,
        actor,
        hostData: {
          kind: 'agent-attempt',
          attemptId: `${step}-${String(attempt)}`,
          workspaceId: 'w',
        },
        outcome: { kind },
      });

      return builder;
    },
    /** The owner's return from a ready position. */
    returnRecord(to: string, feedback: string) {
      returns.push({
        sequence: (sequence += 1),
        at: 'r-at',
        from: { state: 'ready', step: 'x' },
        to,
        feedback,
      });

      return builder;
    },
    /** The active attempt of `step`. */
    active(step: string, actor: WorkflowActor = agent()) {
      const attempt = attempts.filter((record) => record.step === step).length + 1;
      attempts.push({ step, attempt, sequence: (sequence += 1), startedAt: 't', actor });

      return { run: builder.run(), attempt };
    },
    run(): WorkflowRun {
      return {
        workflow: { id: 'wf', version: 1, revision: 'r' },
        position: { state: 'not-started' },
        attempts,
        returns,
      };
    },
  };

  return builder;
}

const priorWork = (run: WorkflowRun, step: string, attempt: number, task?: ExecutionTask) =>
  compilePriorWork({
    run,
    step,
    attempt,
    catalogue,
    ...(task ? { task } : {}),
    tasks: [],
    broken: [],
  });

describe('compilePriorWork', () => {
  it('a retry gets its own previous attempt and the latest review, never a superseded one', () => {
    const { run, attempt } = history()
      .finish('implement', agent('sonnet'), 'implemented', 'Added X in a.ts')
      .finish('review', agent(), 'changes-requested', 'Review 1: fix A')
      .finish('implement', agent('sonnet'), 'implemented', 'Fixed A in a.ts')
      .finish('review', agent(), 'changes-requested', 'Review 2: fix B')
      .active('implement');

    const work = priorWork(run, 'implement', attempt);

    expect(attempt).toBe(3);
    expect(work.handoffTrail).toBeUndefined();
    expect(work.handoffAttempt).toEqual({
      actor: { class: 'agent', provider: 'claude', model: 'opus' },
      agentAttemptId: 'review-2',
    });
    expect(work.previousAttempt).toMatchObject({
      step: 'implement',
      attempt: 2,
      feedback: 'Fixed A in a.ts',
      agentAttemptId: 'implement-2',
      actor: { class: 'agent', model: 'sonnet' },
    });
    expect(JSON.stringify(work)).not.toContain('Review 1');
  });

  it('carries the review a person passed on with no feedback through a gate', () => {
    const { run, attempt } = history()
      .finish('implement', agent(), 'implemented', 'Delivered')
      .finish('review', agent(), 'passed', 'Looks good; note the follow-up on naming')
      .finish('gate', owner, 'approved', '')
      .active('deploy');

    const work = priorWork(run, 'deploy', attempt);

    expect(work.handoffAttempt).toEqual({ actor: { class: 'human' } });
    expect(work.handoffTrail).toEqual([
      {
        passedThroughBy: 'person',
        handoff: {
          kind: 'attempt',
          attempt: expect.objectContaining({
            step: 'review',
            attempt: 1,
            feedback: 'Looks good; note the follow-up on naming',
            agentAttemptId: 'review-1',
          }) as unknown,
        },
      },
    ]);
    // The trail stops at the review: it superseded what the implementer handed over.
    expect(JSON.stringify(work)).not.toContain('Delivered');
    expect(work.previousAttempt).toBeUndefined();
  });

  it("carries the review behind a person's long decision: the decision is the handoff itself", () => {
    const decision = `Approved with conditions.\n${'x'.repeat(3000)}`;
    const { run, attempt } = history()
      .finish('review', agent(), 'passed', 'Review: option B, watch the naming')
      .finish('gate', owner, 'approved', decision)
      .active('deploy');

    expect(priorWork(run, 'deploy', attempt).handoffTrail).toEqual([
      {
        passedThroughBy: 'person',
        handoff: {
          kind: 'attempt',
          attempt: expect.objectContaining({
            step: 'review',
            feedback: 'Review: option B, watch the naming',
          }) as unknown,
        },
      },
    ]);
  });

  it('a wait step passes on what it received when it has no feedback, not when it reports', () => {
    const quiet = history()
      .finish('review', agent(), 'passed', 'Review')
      .finish('wait-tasks', undefined, 'done')
      .active('deploy');
    expect(priorWork(quiet.run, 'deploy', quiet.attempt).handoffTrail).toEqual([
      {
        passedThroughBy: 'wait',
        handoff: {
          kind: 'attempt',
          attempt: expect.objectContaining({ step: 'review' }) as unknown,
        },
      },
    ]);

    const reporting = history()
      .finish('review', agent(), 'passed', 'Review')
      .finish('wait-tasks', undefined, 'escalated', 'Task api escalated')
      .active('deploy');
    expect(priorWork(reporting.run, 'deploy', reporting.attempt).handoffTrail).toBeUndefined();
  });

  it("an owner's return during a gate carries the review the gate received", () => {
    const { run, attempt } = history()
      .finish('implement', agent(), 'implemented', 'Delivered')
      .finish('review', agent(), 'passed', 'Review: fine, but rename Foo')
      .returned('gate', owner, 'implement', 'Please do the rename now')
      .active('implement');

    const work = priorWork(run, 'implement', attempt);

    expect(work.handoffAttempt).toBeUndefined();
    expect(work.handoffTrail).toEqual([
      {
        passedThroughBy: 'return',
        handoff: {
          kind: 'attempt',
          attempt: expect.objectContaining({
            step: 'review',
            feedback: 'Review: fine, but rename Foo',
          }) as unknown,
        },
      },
    ]);
    expect(work.previousAttempt).toMatchObject({ step: 'implement', attempt: 1 });
  });

  it('a return record from a ready position carries the last handoff before it', () => {
    const { run, attempt } = history()
      .finish('implement', agent(), 'implemented', 'Delivered')
      .finish('review', agent(), 'passed', 'Review text')
      .returnRecord('implement', 'Redo it')
      .active('implement');

    expect(priorWork(run, 'implement', attempt).handoffTrail).toEqual([
      {
        passedThroughBy: 'return',
        handoff: {
          kind: 'attempt',
          attempt: expect.objectContaining({ step: 'review' }) as unknown,
        },
      },
    ]);
  });

  it("a rejected result carries the review that attempt was answering, and is the step's previous attempt", () => {
    const { run, attempt } = history()
      .finish('implement', agent(), 'implemented', 'First')
      .finish('review', agent(), 'changes-requested', 'Review 1: fix A')
      .finish('implement', agent(), 'implemented', 'Second', {
        confirmation: {
          state: 'rejected',
          at: 'rejected-at',
          actor: owner,
          feedback: 'Not like this',
        },
      })
      .active('implement');

    const work = priorWork(run, 'implement', attempt);

    expect(work.handoffTrail).toEqual([
      {
        passedThroughBy: 'rejection',
        handoff: {
          kind: 'attempt',
          attempt: expect.objectContaining({
            step: 'review',
            feedback: 'Review 1: fix A',
          }) as unknown,
        },
      },
    ]);
    expect(work.previousAttempt).toMatchObject({
      attempt: 2,
      feedback: 'Second',
      confirmation: 'rejected',
    });
  });

  it('repeated rejections keep the review they all answered and each earlier decision', () => {
    const rejected = (feedback: string): Partial<AttemptRecord> => ({
      confirmation: { state: 'rejected', at: `at-${feedback}`, actor: owner, feedback },
    });
    const { run, attempt } = history()
      .finish('implement', agent(), 'implemented', 'First')
      .finish('review', agent(), 'changes-requested', 'Review 1: fix A')
      .finish('implement', agent(), 'implemented', 'Second', rejected('Owner: not like this'))
      .finish('implement', agent(), 'implemented', 'Third', rejected('Owner: still not'))
      .active('implement');

    const work = priorWork(run, 'implement', attempt);

    expect(attempt).toBe(4);
    expect(work.previousAttempt).toMatchObject({ attempt: 3, feedback: 'Third' });
    expect(work.handoffTrail).toEqual([
      {
        passedThroughBy: 'rejection',
        handoff: {
          kind: 'return',
          by: 'rejection',
          at: 'at-Owner: not like this',
          feedback: 'Owner: not like this',
        },
      },
      {
        passedThroughBy: 'rejection',
        handoff: {
          kind: 'attempt',
          attempt: expect.objectContaining({
            step: 'review',
            feedback: 'Review 1: fix A',
          }) as unknown,
        },
      },
    ]);
  });

  it('keeps the whole trail up to the first superseding record, and stops at its own step', () => {
    const many = history().finish('implement', agent(), 'implemented', 'Delivered');
    for (const gate of ['a', 'b', 'c', 'd']) {
      many.finish(`gate-${gate}`, owner, 'ok');
    }

    const long = many.active('deploy');
    expect(
      priorWork(long.run, 'deploy', long.attempt).handoffTrail?.map((entry) =>
        entry.handoff.kind === 'attempt' ? entry.handoff.attempt.step : 'return',
      ),
    ).toEqual(['gate-c', 'gate-b', 'gate-a', 'implement']);

    const own = history()
      .finish('implement', agent(), 'implemented', 'Delivered')
      .finish('gate', owner, 'ok')
      .returnRecord('implement', 'Again')
      .active('implement');
    const work = priorWork(own.run, 'implement', own.attempt);
    expect(work.handoffTrail).toEqual([
      {
        passedThroughBy: 'return',
        handoff: { kind: 'attempt', attempt: expect.objectContaining({ step: 'gate' }) as unknown },
      },
    ]);
    expect(work.previousAttempt).toMatchObject({ step: 'implement', feedback: 'Delivered' });
  });

  it("lists what each direct dependency delivered: every step's last finished attempt", () => {
    const delivered = history()
      .finish('implement', agent('sonnet'), 'implemented', 'Draft')
      .finish('review', agent(), 'changes-requested', 'Fix it')
      .finish('implement', agent('sonnet'), 'implemented', 'Added EventMode in Mode.cs')
      .finish('review', agent(), 'passed', 'Fine')
      .run();
    const byPerson = history().finish('implement', owner, 'implemented', 'Done by hand').run();
    const task = (taskId: string, run?: WorkflowRun, dependsOn: string[] = []): ExecutionTask => ({
      specId: 'spec',
      taskId,
      title: `Title ${taskId}`,
      type: 'implementation',
      status: 'ready',
      dependsOn,
      origin: { kind: 'manual', actorId: 'owner' },
      documents: [],
      ...(run ? { run: { ...run, position: { state: 'terminal', outcome: 'completed' } } } : {}),
    });
    const subject = task('consumer', undefined, ['spi', 'manual', 'gone', 'nowhere']);

    const work = compilePriorWork({
      run: history().active('implement').run,
      step: 'implement',
      attempt: 1,
      catalogue,
      task: subject,
      tasks: [task('spi', delivered), task('manual', byPerson), subject],
      broken: ['gone'],
    });

    expect(work.dependencies?.map((dependency) => [dependency.id, dependency.status])).toEqual([
      ['spi', 'ready'],
      ['manual', 'ready'],
      ['gone', 'broken'],
      ['nowhere', 'missing'],
    ]);
    expect(work.dependencies?.[0]).toMatchObject({
      title: 'Title spi',
      state: 'terminal',
      outcome: 'completed',
      steps: [
        {
          step: 'implement',
          attempt: 2,
          feedback: 'Added EventMode in Mode.cs',
          agentAttemptId: 'implement-2',
        },
        { step: 'review', attempt: 2, feedback: 'Fine' },
      ],
    });
    expect(work.dependencies?.[1]?.steps).toEqual([
      expect.objectContaining({ actor: { class: 'human' }, feedback: 'Done by hand' }),
    ]);
    expect(work.dependencies?.[1]?.steps[0]?.agentAttemptId).toBeUndefined();
  });
});

describe('interrupted work before an attempt', () => {
  it("keeps an interrupted attempt's work across a Take over for the review of the step", () => {
    const { run, attempt } = history()
      .ended('implement', agent(), 'interrupted')
      .ended('implement', agent('sonnet'), 'taken-over')
      .finish('implement', owner, 'implemented', 'Finished by hand')
      .active('review');

    const work = priorWork(run, 'review', attempt);

    expect(work.handoffAttempt?.interruptedBefore).toMatchObject({
      attempts: [{ step: 'implement', attempt: 1, agentAttemptId: 'implement-1' }],
      total: 1,
    });
  });

  it('passes over a rejected result of the step but stops at a Return', () => {
    const rejected = history()
      .ended('implement', agent(), 'interrupted')
      .finish('implement', agent(), 'implemented', 'Done', {
        confirmation: { state: 'rejected', feedback: 'No' } as AttemptRecord['confirmation'],
      })
      .active('implement');

    expect(
      priorWork(rejected.run, 'implement', rejected.attempt).interrupted?.attempts.map(
        (entry) => entry.attempt,
      ),
    ).toEqual([1]);

    const returned = history()
      .ended('implement', agent(), 'interrupted')
      .returnRecord('implement', 'Start over')
      .active('implement');

    expect(priorWork(returned.run, 'implement', returned.attempt).interrupted).toBeUndefined();
  });
});

describe('attempt commits', () => {
  const journal = (postActions: AgentAttemptJournal['postActions']) =>
    ({ postActions }) as AgentAttemptJournal;

  it("reads the commit from the journal and leaves SpecFlow's own records out of its files", () => {
    expect(
      attemptCommitOf(
        journal([
          {
            kind: 'attempt-commit',
            operationId: 'o',
            stepTitle: 'Implement',
            state: 'done',
            outcomes: [
              {
                action: 'attempt-commit',
                status: 'completed',
                commit: {
                  sha: 'abc123',
                  documents: 1,
                  files: 2,
                  paths: [
                    'specs/active/s/.execution/run.yaml',
                    'specs/active/s/tasks/t/task.yaml',
                    'specs/active/s/tasks/t/notes.md',
                    'src/Mode.cs',
                  ],
                },
              },
            ],
          },
        ]),
        'specs/active/s',
      ),
    ).toEqual({
      state: 'committed',
      sha: 'abc123',
      files: ['specs/active/s/tasks/t/notes.md', 'src/Mode.cs'],
    });
    expect(attemptCommitOf(journal(undefined), undefined)).toEqual({ state: 'none' });
    expect(
      attemptCommitOf(
        journal([{ kind: 'attempt-commit', operationId: 'o', stepTitle: 'I', state: 'failed' }]),
        undefined,
      ),
    ).toEqual({ state: 'failed' });
  });

  it('fills the commit of every agent attempt the prior work names; unknown without a journal', async () => {
    const { run, attempt } = history()
      .finish('implement', agent(), 'implemented', 'Delivered')
      .finish('gate', owner, 'ok')
      .active('review');
    const context = {
      subject: { kind: 'specification', specId: 'spec' },
      ...priorWork(run, 'review', attempt),
    } as unknown as StepContext;
    const asked: string[] = [];
    const commits: Record<string, PriorAttemptCommit> = {
      'implement-1': { state: 'committed', sha: 'abc', files: ['a.ts'] },
    };

    const filled = await withAttemptCommits(
      {
        attemptCommits: (_specId, ids) => {
          asked.push(...ids);

          return Promise.resolve(
            new Map(ids.map((id) => [id, commits[id] ?? { state: 'unknown' as const }])),
          );
        },
      },
      context,
    );

    expect(asked).toEqual(['implement-1']);
    const entry = filled.handoffTrail?.[0]?.handoff;
    expect(entry?.kind === 'attempt' ? entry.attempt.commit : undefined).toEqual(
      commits['implement-1'],
    );
    expect(filled.handoffAttempt).toEqual({ actor: { class: 'human' } });
  });

  it("gives a review step the commit of the implementer's attempt it reviews", async () => {
    const { run, attempt } = history()
      .finish('implement', agent(), 'implemented', 'Delivered')
      .active('review');
    const context = {
      subject: { kind: 'specification', specId: 'spec' },
      ...priorWork(run, 'review', attempt),
    } as unknown as StepContext;

    const filled = await withAttemptCommits(
      {
        attemptCommits: (_specId, ids) =>
          Promise.resolve(
            new Map(
              ids.map((id) => [id, { state: 'committed', sha: 'abc', files: ['a.ts'] } as const]),
            ),
          ),
      },
      context,
    );

    expect(filled.handoffAttempt).toEqual({
      actor: { class: 'agent', provider: 'claude', model: 'opus' },
      agentAttemptId: 'implement-1',
      commit: { state: 'committed', sha: 'abc', files: ['a.ts'] },
    });
  });

  it('reads the commits of what the brief shows in one batch, and of everything for the full read', async () => {
    const dependencyRun = (id: string) =>
      history().finish(`implement-${id}`, agent(), 'implemented', `Delivered ${id}`).run();
    const tasks = Array.from({ length: 14 }, (_, index): ExecutionTask => ({
      specId: 'spec',
      taskId: `dep-${String(index)}`,
      title: 'Dependency',
      type: 'implementation',
      status: 'ready',
      dependsOn: [],
      origin: { kind: 'manual', actorId: 'owner' },
      documents: [],
      run: dependencyRun(String(index)),
    }));
    const consumer: ExecutionTask = {
      ...tasks[0]!,
      taskId: 'consumer',
      dependsOn: tasks.map((task) => task.taskId),
    };
    delete (consumer as { run?: unknown }).run;
    const context = {
      subject: { kind: 'task', specId: 'spec', taskId: 'consumer' },
      ...compilePriorWork({
        run: history().active('implement').run,
        step: 'implement',
        attempt: 1,
        catalogue,
        task: consumer,
        tasks,
        broken: [],
      }),
    } as unknown as StepContext;
    const batches: string[][] = [];
    const source = {
      attemptCommits: (_specId: string, ids: readonly string[]) => {
        batches.push([...ids]);

        return Promise.resolve(new Map(ids.map((id) => [id, { state: 'none' as const }])));
      },
    };

    const brief = await withAttemptCommits(source, context, PRIOR_WORK_BRIEF_LIMITS);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(PRIOR_WORK_BRIEF_LIMITS.dependencies);
    expect(brief.dependencies?.[9]?.steps[0]?.commit).toEqual({ state: 'none' });
    expect(brief.dependencies?.[10]?.steps[0]?.commit).toBeUndefined();

    await withAttemptCommits(source, context);
    expect(batches).toHaveLength(2);
    expect(batches[1]).toHaveLength(14);
  });
});

describe('the unconfirmed findings of attempts that ended without a result', () => {
  /** `review` may suspend itself with `blocked`; every other transition is an ordinary finish. */
  const definition = {
    id: 'wf',
    version: 1,
    steps: [
      {
        id: 'review',
        kind: 'work',
        transitions: [
          { id: 'blocked', annotations: { escalate: true } },
          { id: 'failed', annotations: {} },
        ],
      },
    ],
  } as unknown as NonNullable<ReturnType<PriorWorkInput['catalogue']['workflow']>>;
  const described: PriorWorkInput['catalogue'] = { workflow: () => definition };
  const raised = (text: string): UnrecordedFinding => ({
    change: 'raised',
    place: 'a.ts',
    severity: 'minor',
    text,
  });
  const recording = (entry: UnrecordedFinding): Partial<AttemptRecord> => ({
    outcome: {
      kind: 'transition',
      transition: 'blocked',
      artifacts: [],
      hostData: { kind: 'findings', findings: [{ id: 'F1', ...entry }] },
    },
  });
  const unconfirmed = async (
    { run, attempt }: { run: WorkflowRun; attempt: number },
    said: Readonly<Record<string, readonly UnrecordedFinding[]>>,
    open: readonly string[] = [],
  ) => {
    const context = {
      subject: { kind: 'specification', specId: 'spec' },
      findings: { open: open.map((id) => ({ id })) },
      ...compilePriorWork({
        run: {
          ...run,
          workflow: { ...run.workflow, revision: sha256Hex(canonicalJson(definition)) },
        },
        step: 'review',
        attempt,
        catalogue: described,
        tasks: [],
        broken: [],
      }),
    } as unknown as StepContext;
    const filled = await withAttemptCommits(
      {
        attemptCommits: () => Promise.resolve(new Map()),
        refusedFindings: (_specId, ids) =>
          Promise.resolve(
            new Map(
              ids.flatMap((id) =>
                said[id] ? [[id, { refused: 'owner-rejected' as const, findings: said[id] }]] : [],
              ),
            ),
          ),
      },
      context,
    );
    expect(filled).not.toHaveProperty('endedWithoutResult');

    return filled.unconfirmedFindings?.map((entry) => [
      entry.attempt,
      entry.ended,
      entry.findings.map((finding) => finding.text),
    ]);
  };

  it('come from the whole chain, each entry once, across the work of other steps', async () => {
    const active = history()
      .ended('review', agent(), 'interrupted')
      .finish('implement', agent(), 'implemented')
      .ended('review', agent(), 'taken-over')
      .ended('review', agent(), 'interrupted')
      .active('review');

    expect(
      await unconfirmed(active, {
        'review-1': [raised('A'), raised('B')],
        'review-3': [raised('B'), raised('C')],
      }),
    ).toEqual([
      [3, 'interrupted', ['B', 'C']],
      [1, 'interrupted', ['A']],
    ]);
  });

  it('end with the next ordinary finish of the step', async () => {
    const active = history()
      .ended('review', agent(), 'interrupted')
      .finish('review', agent(), 'failed')
      .active('review');

    expect(await unconfirmed(active, { 'review-1': [raised('A')] })).toBeUndefined();
  });

  it('go on behind a suspension, without what it recorded', async () => {
    const active = history()
      .ended('review', agent(), 'interrupted')
      .finish('review', agent(), 'blocked', undefined, recording(raised('A')))
      .active('review');

    expect(await unconfirmed(active, { 'review-1': [raised('A'), raised('B')] })).toEqual([
      [1, 'interrupted', ['B']],
    ]);
  });

  it('leave out a change of a finding that is closed by now', async () => {
    const active = history().ended('review', agent(), 'interrupted').active('review');
    const said = {
      'review-1': [
        { id: 'F1', change: 'verified' as const, text: 'Open one.' },
        { id: 'F2', change: 'verified' as const, text: 'Closed one.' },
      ],
    };

    expect(await unconfirmed(active, said, ['F1'])).toEqual([[1, 'interrupted', ['Open one.']]]);
  });
});
