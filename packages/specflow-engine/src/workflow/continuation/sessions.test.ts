import { describe, expect, it } from 'vitest';

import type { AgentArchetype, WorkflowDefinition, WorkStep } from '../definitions/model';
import type { AttemptRecord, WorkflowRun } from '../state/model';
import {
  chooseSessions,
  chosenCandidate,
  sessionCandidates,
  sessionChoices,
  SESSION_CHOICE_LIMIT,
} from './sessions';

const archetype = (id: string, sessionPolicy?: 'own' | 'fresh'): AgentArchetype => ({
  id,
  title: id,
  description: id,
  preferredProvider: 'claude',
  ...(sessionPolicy ? { sessionPolicy } : {}),
  providers: [{ provider: 'claude', model: 'opus' }, { provider: 'codex' }],
});
const implementer = archetype('implementer');
const implementerUi = archetype('implementer-ui');
const reviewer = archetype('reviewer', 'own');

const step = (id: string, archetypeId: string, sessionGroup?: string): WorkStep => ({
  kind: 'work',
  id,
  title: id.toUpperCase(),
  purpose: id,
  executors: ['agent', 'human'],
  annotations: {
    archetype: archetypeId,
    interaction: 'autonomous',
    ...(sessionGroup ? { sessionGroup } : {}),
  },
  transitions: [],
});

/** impl-be → review-be → impl-fe → review-fe, with the groups a scenario gives each step. */
const definitionWith = (groups: Partial<Record<string, string>>): WorkflowDefinition =>
  ({
    id: 'task-split',
    version: 1,
    title: 'Split',
    description: 'Split',
    entryStep: 'impl-be',
    annotations: { subject: 'task' },
    returns: [],
    steps: [
      step('impl-be', 'implementer', groups['impl-be']),
      step('review-be', 'reviewer', groups['review-be']),
      step('impl-fe', 'implementer-ui', groups['impl-fe']),
      step('review-fe', 'reviewer', groups['review-fe']),
    ],
  }) as unknown as WorkflowDefinition;

/** A run whose agent attempts worked in these Sessions, in this order. */
const runOf = (
  attempts: readonly (readonly [
    step: string,
    archetype: string | undefined,
    session: string,
    ended?: Pick<AttemptRecord, 'outcome' | 'confirmation'>,
  ])[],
): WorkflowRun => {
  const counts = new Map<string, number>();
  const records = attempts.map(([stepId, archetypeId, sessionId, ended], index): AttemptRecord => {
    const attempt = (counts.get(stepId) ?? 0) + 1;
    counts.set(stepId, attempt);

    return {
      step: stepId,
      attempt,
      sequence: index + 1,
      startedAt: '2026-12-08T10:00:00.000Z',
      endedAt: `2026-12-08T1${String(index % 10)}:30:00.000Z`,
      actor: {
        class: 'agent',
        details: {
          ...(archetypeId !== undefined ? { archetype: archetypeId } : {}),
          provider: 'claude',
          model: 'opus',
          sessionId,
        },
      },
      ...ended,
    };
  });

  return {
    workflow: { id: 'task-split', version: 1, revision: 'r' },
    position: { state: 'ready', step: 'x' },
    attempts: records,
    returns: [],
  } as unknown as WorkflowRun;
};

const choose = (
  definition: WorkflowDefinition,
  run: WorkflowRun | undefined,
  stepId: string,
  role: AgentArchetype,
) =>
  sessionChoices({
    ...(run ? { run } : {}),
    definition,
    step: definition.steps.find((entry) => entry.id === stepId) as WorkStep,
    archetype: role,
  });

const reuse = (sessionId: string) => ({ kind: 'reuse', sessionId });
const fresh = { kind: 'fresh' };

describe('sessionChoices', () => {
  it('A: without groups every step prefers a new Session; the latest one is offered as well', () => {
    const definition = definitionWith({});
    expect(choose(definition, undefined, 'impl-be', implementer)).toEqual({
      preferred: fresh,
      reuse: [],
    });

    const choices = choose(
      definition,
      runOf([['impl-be', 'implementer', 's1']]),
      'impl-fe',
      implementerUi,
    );
    expect(choices.preferred).toEqual(fresh);
    expect(choices.reuse).toEqual([
      {
        sessionId: 's1',
        source: 'current',
        origin: { step: 'impl-be', attempt: 1, at: '2026-12-08T10:30:00.000Z' },
        provider: 'claude',
        model: 'opus',
      },
    ]);
  });

  it('B: one group for every step continues the same Session (an any reviewer)', () => {
    const definition = definitionWith({
      'impl-be': 'main',
      'review-be': 'main',
      'impl-fe': 'main',
      'review-fe': 'main',
    });
    const anyReviewer = archetype('reviewer');
    const run = runOf([
      ['impl-be', 'implementer', 's1'],
      ['review-be', 'reviewer', 's1'],
      ['impl-fe', 'implementer-ui', 's1'],
    ]);
    const choices = choose(definition, run, 'review-fe', anyReviewer);

    expect(choices.preferred).toEqual(reuse('s1'));
    expect(choices.reuse).toEqual([
      expect.objectContaining({ sessionId: 's1', source: 'current' }),
    ]);
    expect(choices.reuse[0]).not.toHaveProperty('refusal');
  });

  describe('C: an implementation group and a review group (reviewer own)', () => {
    const definition = definitionWith({
      'impl-be': 'implementation',
      'impl-fe': 'implementation',
      'review-be': 'review',
      'review-fe': 'review',
    });

    it("the first review prefers a new Session; the author's Session is not its own", () => {
      const choices = choose(
        definition,
        runOf([['impl-be', 'implementer', 's1']]),
        'review-be',
        reviewer,
      );

      // Not offered at all, and still refused when a start names it.
      expect(choices).toEqual({ preferred: fresh, reuse: [] });
      expect(
        chosenCandidate(runOf([['impl-be', 'implementer', 's1']]), reviewer, {
          kind: 'reuse',
          sessionId: 's1',
        }),
      ).toMatchObject({ refusal: 'session-policy' });
    });

    it('the second implementation prefers its group, while the current Session is another one', () => {
      const run = runOf([
        ['impl-be', 'implementer', 's1'],
        ['review-be', 'reviewer', 's2'],
      ]);
      const choices = choose(definition, run, 'impl-fe', implementerUi);

      expect(choices.preferred).toEqual(reuse('s1'));
      expect(choices.reuse).toEqual([
        expect.objectContaining({
          sessionId: 's2',
          source: 'current',
          origin: { step: 'review-be', attempt: 1, at: '2026-12-08T11:30:00.000Z' },
        }),
        expect.objectContaining({
          sessionId: 's1',
          source: 'earlier',
          origin: { step: 'impl-be', attempt: 1, at: '2026-12-08T10:30:00.000Z' },
        }),
      ]);
      expect(choices.reuse.every((candidate) => candidate.refusal === undefined)).toBe(true);
    });

    it("the second review continues the reviewer's own Session", () => {
      const run = runOf([
        ['impl-be', 'implementer', 's1'],
        ['review-be', 'reviewer', 's2'],
        ['impl-fe', 'implementer-ui', 's1'],
      ]);
      const choices = choose(definition, run, 'review-fe', reviewer);

      expect(choices.preferred).toEqual(reuse('s2'));
      expect(choices.reuse).toEqual([
        expect.objectContaining({ sessionId: 's2', source: 'earlier' }),
      ]);
      expect(choices.reuse[0]).not.toHaveProperty('refusal');
    });
  });

  it("D: a requested change goes back to the implementer's Session, the re-review to its own", () => {
    const definition = definitionWith({ 'impl-be': 'impl-be', 'review-be': 'review-be' });
    const afterReview = runOf([
      ['impl-be', 'implementer', 's1'],
      ['review-be', 'reviewer', 's2'],
    ]);
    const back = choose(definition, afterReview, 'impl-be', implementer);
    expect(back.preferred).toEqual(reuse('s1'));
    expect(back.reuse.map((candidate) => [candidate.sessionId, candidate.refusal])).toEqual([
      ['s2', undefined],
      ['s1', undefined],
    ]);

    const fixed = runOf([
      ['impl-be', 'implementer', 's1'],
      ['review-be', 'reviewer', 's2'],
      ['impl-be', 'implementer', 's1'],
    ]);
    expect(choose(definition, fixed, 'review-be', reviewer)).toMatchObject({
      preferred: reuse('s2'),
      reuse: [{ sessionId: 's2', source: 'earlier', origin: { step: 'review-be', attempt: 1 } }],
    });
  });

  it('E: a group per step still starts new for another role, then returns to its own Session', () => {
    const definition = definitionWith({
      'impl-be': 'impl-be',
      'review-be': 'review-be',
      'impl-fe': 'impl-fe',
      'review-fe': 'review-fe',
    });
    const reviewed = runOf([
      ['impl-be', 'implementer', 's1'],
      ['review-be', 'reviewer', 's2'],
    ]);
    expect(choose(definition, reviewed, 'impl-fe', implementerUi).preferred).toEqual(fresh);

    // review-fe requested changes: impl-fe goes back to s3, then review-fe to s4.
    const failed = runOf([
      ['impl-be', 'implementer', 's1'],
      ['review-be', 'reviewer', 's2'],
      ['impl-fe', 'implementer-ui', 's3'],
      ['review-fe', 'reviewer', 's4'],
    ]);
    expect(choose(definition, failed, 'impl-fe', implementerUi).preferred).toEqual(reuse('s3'));
    const fixed = runOf([
      ['impl-be', 'implementer', 's1'],
      ['review-be', 'reviewer', 's2'],
      ['impl-fe', 'implementer-ui', 's3'],
      ['review-fe', 'reviewer', 's4'],
      ['impl-fe', 'implementer-ui', 's3'],
    ]);
    expect(choose(definition, fixed, 'review-fe', reviewer).preferred).toEqual(reuse('s4'));
  });

  it('after the owner chose a new Session, the group prefers that one (the latest started)', () => {
    const definition = definitionWith({ 'impl-be': 'implementation', 'impl-fe': 'implementation' });
    const run = runOf([
      ['impl-be', 'implementer', 's1'],
      ['review-be', 'reviewer', 's2'],
      // The owner chose a new Session for impl-fe although s1 was preferred.
      ['impl-fe', 'implementer-ui', 's5'],
      ['review-be', 'reviewer', 's2'],
    ]);

    expect(choose(definition, run, 'impl-be', implementer).preferred).toEqual(reuse('s5'));
  });

  it('own: a Session another role worked in no longer satisfies the reviewer', () => {
    const definition = definitionWith({ 'review-be': 'review', 'review-fe': 'review' });
    // An implementer with `any` continued the reviewer's Session.
    const run = runOf([
      ['review-be', 'reviewer', 's2'],
      ['impl-fe', 'implementer-ui', 's2'],
    ]);

    expect(choose(definition, run, 'review-fe', reviewer)).toMatchObject({
      preferred: reuse('s2'),
      reuse: [{ sessionId: 's2', source: 'current', refusal: 'session-policy' }],
    });
    // An attempt that names no archetype counts as another role.
    expect(
      choose(definition, runOf([['review-be', undefined, 's2']]), 'review-fe', reviewer).reuse[0],
    ).toMatchObject({ refusal: 'session-policy' });
  });

  it("continues the role's newest Session whichever step or group it worked in", () => {
    const definition = definitionWith({ 'review-be': 'review-be', 'review-fe': 'review-fe' });
    const run = runOf([
      ['review-fe', 'reviewer', 's1'],
      ['impl-be', 'implementer', 's2'],
      ['review-be', 'reviewer', 's3'],
      ['impl-be', 'implementer', 's2'],
    ]);
    const choices = choose(definition, run, 'review-fe', reviewer);

    // s1 did this very step, s3 is the reviewer's newest; the author's s2 is never offered.
    expect(choices.preferred).toEqual(reuse('s3'));
    expect(choices.reuse.map((entry) => entry.sessionId)).toEqual(['s3', 's1']);
  });

  it('a step without a group prefers the Session of its own archetype', () => {
    const run = runOf([
      ['impl-be', 'implementer', 's1'],
      ['review-be', 'reviewer', 's2'],
    ]);

    expect(choose(definitionWith({}), run, 'impl-be', implementer).preferred).toEqual(reuse('s1'));
  });

  it('prefers an older Session of the role over a newer one the definitions refuse', () => {
    const run = runOf([
      ['review-be', 'reviewer', 's1'],
      ['review-fe', 'reviewer', 's2'],
      // Another role continued the newer review Session: it is not the reviewer's own any more.
      ['impl-fe', 'implementer-ui', 's2'],
    ]);

    expect(choose(definitionWith({}), run, 'review-be', reviewer)).toMatchObject({
      preferred: reuse('s1'),
      reuse: [{ sessionId: 's1' }],
    });
  });

  describe('how the latest attempt in a Session ended', () => {
    const definition = definitionWith({});
    const decided = { at: 't', actor: { class: 'human' } } as never;

    it('interrupted: listed, never the default', () => {
      const interrupted = { outcome: { kind: 'interrupted' } } as const;
      const afterReview = runOf([
        ['impl-be', 'implementer', 's1'],
        ['impl-be', 'implementer', 's2', interrupted],
        ['review-be', 'reviewer', 's3'],
      ]);
      const choices = choose(definition, afterReview, 'impl-be', implementer);
      expect(choices.preferred).toEqual(reuse('s1'));
      expect(choices.reuse.map((entry) => entry.sessionId)).toEqual(['s3', 's2', 's1']);

      // The role's only Session: a new one.
      const only = runOf([
        ['impl-be', 'implementer', 's2', interrupted],
        ['review-be', 'reviewer', 's3'],
      ]);
      expect(choose(definition, only, 'impl-be', implementer).preferred).toEqual(fresh);

      // Continued since then by a later attempt: the default again.
      const later = runOf([
        ['impl-be', 'implementer', 's2', interrupted],
        ['review-be', 'reviewer', 's3'],
        ['impl-be', 'implementer', 's2'],
      ]);
      expect(choose(definition, later, 'impl-be', implementer).preferred).toEqual(reuse('s2'));
    });

    it.each([
      [
        'rejected by the owner',
        {
          outcome: { kind: 'transition', transition: 'done', artifacts: [] },
          confirmation: { state: 'rejected', ...(decided as object), feedback: 'Again.' },
        },
      ],
      ['returned by the owner', { outcome: { kind: 'returned', to: 'impl-be' } }],
      ['taken over', { outcome: { kind: 'taken-over' } }],
    ])('%s: the default for the rework', (_name, ended) => {
      const run = runOf([
        ['impl-be', 'implementer', 's1'],
        ['impl-be', 'implementer', 's2', ended as never],
      ]);

      expect(choose(definition, run, 'impl-be', implementer).preferred).toEqual(reuse('s2'));
    });
  });

  describe('chosen again without the Sessions that are gone', () => {
    const definition = definitionWith({});
    const candidatesOf = (run: WorkflowRun, stepId: string, role: AgentArchetype) =>
      sessionCandidates({
        run,
        definition,
        step: definition.steps.find((entry) => entry.id === stepId) as WorkStep,
        archetype: role,
      });

    it("the default is the role's next one, then a new Session; the gone ones stay listed", () => {
      const candidates = candidatesOf(
        runOf([
          ['impl-be', 'implementer', 's1'],
          ['impl-be', 'implementer', 's2'],
          ['review-be', 'reviewer', 's3'],
        ]),
        'impl-be',
        implementer,
      );
      const ids = ['s3', 's2', 's1'];

      for (const [gone, preferred] of [
        [[], reuse('s2')],
        [['s2'], reuse('s1')],
        [['s1', 's2'], fresh],
      ] as const) {
        const choices = chooseSessions(candidates, new Set(gone));
        expect(choices.preferred).toEqual(preferred);
        expect(choices.reuse.map((entry) => entry.sessionId)).toEqual(ids);
      }
    });

    it('a refused one is the default only while it exists', () => {
      const candidates = candidatesOf(
        runOf([
          ['review-be', 'reviewer', 's2'],
          ['impl-fe', 'implementer-ui', 's2'],
        ]),
        'review-fe',
        reviewer,
      );

      expect(chooseSessions(candidates).preferred).toEqual(reuse('s2'));
      expect(chooseSessions(candidates, new Set(['s2']))).toEqual({ preferred: fresh, reuse: [] });
    });
  });

  it('lists at most the limit, keeps the preferred one and counts the rest', () => {
    const others = Array.from(
      { length: SESSION_CHOICE_LIMIT + 3 },
      (_, index) => ['review-be', 'reviewer', `r${String(index)}`] as const,
    );
    const run = runOf([['impl-be', 'implementer', 's1'], ...others]);
    const choices = choose(definitionWith({}), run, 'impl-be', implementer);

    expect(choices.reuse).toHaveLength(SESSION_CHOICE_LIMIT);
    expect(choices.reuse[0]?.sessionId).toBe(`r${String(SESSION_CHOICE_LIMIT + 2)}`);
    expect(choices.reuse.at(-1)?.sessionId).toBe('s1');
    expect(choices.preferred).toEqual(reuse('s1'));
    expect(choices.omitted).toBe(4);
  });

  it('fresh: no Session is offered; a provider the role does not list refuses nothing', () => {
    const definition = definitionWith({});
    const run = runOf([['impl-be', 'implementer', 's1']]);
    expect(choose(definition, run, 'impl-be', archetype('implementer', 'fresh'))).toEqual({
      preferred: fresh,
      reuse: [],
    });
    const codexOnly: AgentArchetype = { ...implementer, providers: [{ provider: 'codex' }] };
    // The list is a preference: the Session the owner started with another agent stays the role's.
    const own = choose(definition, run, 'impl-be', codexOnly);
    expect(own).toMatchObject({ preferred: reuse('s1'), reuse: [{ sessionId: 's1' }] });
    expect(own.reuse[0]).not.toHaveProperty('refusal');
    expect(
      choose(definition, run, 'impl-fe', { ...codexOnly, id: 'implementer-ui' }),
    ).toMatchObject({ preferred: fresh, reuse: [{ sessionId: 's1' }] });
  });

  it('reads only the run it is given: another workflow instance starts new', () => {
    const definition = definitionWith({ 'impl-be': 'implementation' });
    const other = runOf([]);

    expect(choose(definition, other, 'impl-be', implementer)).toEqual({
      preferred: fresh,
      reuse: [],
    });
  });
});
