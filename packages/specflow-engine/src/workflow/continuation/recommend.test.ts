import { describe, expect, it } from 'vitest';

import type { AgentArchetype, WorkflowDefinition, WorkStep } from '../definitions/model';
import type { FindingSignal } from '../findings/signals';
import type { AttemptRecord, WorkflowRun } from '../state/model';
import {
  recommendAgent,
  recommendationFacts,
  type ProviderCondition,
  type RecommendationFacts,
} from './recommend';
import { sessionCandidates } from './sessions';

/** Names that say nothing: only the verdicts tell the steps apart. */
const step = (id: string, verdicts?: { passes: string; returns: string }): WorkStep =>
  ({
    kind: 'work',
    id,
    title: id,
    purpose: id,
    executors: ['agent', 'human'],
    annotations: { archetype: verdicts ? 'judge' : 'maker', interaction: 'autonomous' },
    transitions: verdicts
      ? (['passes', 'returns'] as const).map((verdict) => ({
          id: verdicts[verdict],
          result: verdicts[verdict],
          feedback: 'optional',
          annotations: { verdict },
        }))
      : [{ id: 'onward', feedback: 'optional', annotations: {} }],
  }) as unknown as WorkStep;
const definition = {
  id: 'w',
  version: 1,
  steps: [
    step('amber'),
    step('birch', { passes: 'blue', returns: 'red' }),
    step('cedar', { passes: 'north', returns: 'south' }),
    step('dune'),
  ],
  annotations: {},
} as unknown as WorkflowDefinition;
const at = (id: string) => definition.steps.find((entry) => entry.id === id) as WorkStep;

const role = (more: Partial<AgentArchetype> = {}): AgentArchetype => ({
  id: 'judge',
  title: 'Judge',
  description: '',
  preferredProvider: 'p1',
  providers: [
    { provider: 'p2', model: 'm2', effort: 'low' },
    { provider: 'p1', model: 'm1', effort: 'medium' },
    { provider: 'p3', model: 'm3' },
  ],
  ...more,
});
const maker = role({ id: 'maker' });

type Entry =
  | 'return'
  | readonly [
      step: string,
      who: string,
      ending?: string,
      details?: { session?: string; effort?: string; model?: string; rejected?: true },
    ];

/** `who`: a provider, or `person`; `ending`: a transition or another outcome kind. */
const runOf = (...entries: readonly Entry[]): WorkflowRun => {
  const attempts: AttemptRecord[] = [];
  const returns: { sequence: number; to: string; from: unknown }[] = [];
  entries.forEach((entry, index) => {
    const sequence = index + 1;
    if (entry === 'return') {
      returns.push({ sequence, to: 'amber', from: { state: 'ready', step: 'x' } });

      return;
    }

    const [stepId, who, ending = 'onward', details = {}] = entry;
    const archetype = ['birch', 'cedar'].includes(stepId) ? 'judge' : 'maker';
    attempts.push({
      step: stepId,
      attempt: sequence,
      sequence,
      startedAt: '2026-12-24T10:00:00.000Z',
      endedAt: '2026-12-24T11:00:00.000Z',
      actor:
        who === 'person'
          ? { class: 'human', details: { actorId: 'x', trust: 'local' } }
          : {
              class: 'agent',
              details: {
                archetype,
                provider: who,
                model: details.model ?? who.replace('p', 'm'),
                sessionId: details.session ?? `s${String(sequence)}`,
              },
            },
      hostData: {
        kind: 'agent-attempt',
        attemptId: `a${String(sequence)}`,
        workspaceId: 'w',
        launch: { session: 'fresh', ...(details.effort ? { effort: details.effort } : {}) },
      },
      outcome: ['taken-over', 'interrupted', 'returned'].includes(ending)
        ? { kind: ending }
        : { kind: 'transition', transition: ending, artifacts: [] },
      ...(details.rejected ? { confirmation: { state: 'rejected' } } : {}),
    } as unknown as AttemptRecord);
  });

  return {
    workflow: { id: 'w', version: 1, revision: 'r' },
    position: { state: 'ready', step: 'x' },
    attempts,
    returns,
  } as unknown as WorkflowRun;
};

const factsOf = (
  stepId: string,
  run: WorkflowRun | undefined,
  options: { archetype?: AgentArchetype; signals?: readonly FindingSignal[] } = {},
) =>
  recommendationFacts({
    definition,
    ...(run ? { run } : {}),
    step: at(stepId),
    archetype: options.archetype ?? (stepId === 'birch' || stepId === 'cedar' ? role() : maker),
    ...(options.signals ? { signals: options.signals } : {}),
  });
const authorsOf = (stepId: string, ...entries: readonly Entry[]) =>
  factsOf(stepId, runOf(...entries)).authors;

describe('the authors of the judged work', () => {
  it('are the agents of the steps that judge nothing, whatever the steps are called', () => {
    expect(authorsOf('birch', ['amber', 'p1'], ['dune', 'p2'])).toEqual(['p1', 'p2']);
    expect(authorsOf('cedar', ['amber', 'p1'], ['birch', 'p2', 'blue'])).toEqual(['p1']);
  });

  it('are nobody for a step that judges nothing, and before the run exists', () => {
    expect(authorsOf('dune', ['amber', 'p1'])).toEqual([]);
    expect(factsOf('birch', undefined).authors).toEqual([]);
  });

  it('leave a person out: beside agents the agents count, alone nobody does', () => {
    expect(authorsOf('birch', ['amber', 'p1'], ['dune', 'person'])).toEqual(['p1']);
    expect(authorsOf('birch', ['amber', 'person'])).toEqual([]);
  });

  it.each(['taken-over', 'interrupted', 'returned'])(
    'include an agent whose attempt was %s',
    (e) => {
      expect(authorsOf('birch', ['amber', 'p1', e], ['amber', 'person'])).toEqual(['p1']);
    },
  );

  it('start anew with the first work after a judgement passed', () => {
    const passed: readonly Entry[] = [
      ['amber', 'p1'],
      ['birch', 'p3', 'blue'],
    ];
    expect(authorsOf('cedar', ...passed)).toEqual(['p1']);
    expect(authorsOf('cedar', ...passed, ['dune', 'p2'])).toEqual(['p2']);
    expect(authorsOf('cedar', ...passed, ['dune', 'person'])).toEqual([]);
  });

  it('keep the work that was sent back, also after an earlier judgement passed it', () => {
    expect(authorsOf('birch', ['amber', 'p1'], ['birch', 'p3', 'red'], ['amber', 'p2'])).toEqual([
      'p1',
      'p2',
    ]);
    expect(
      authorsOf(
        'cedar',
        ['amber', 'p1'],
        ['birch', 'p3', 'blue'],
        ['cedar', 'p3', 'south'],
        ['amber', 'p2'],
        ['birch', 'p3', 'blue'],
      ),
    ).toEqual(['p1', 'p2']);
  });

  it('keep the work a judgement passed when a later one escalated', () => {
    expect(
      authorsOf(
        'birch',
        ['amber', 'p1'],
        ['birch', 'p3', 'blue'],
        ['cedar', 'p3', 'up'],
        ['dune', 'p2'],
      ),
    ).toEqual(['p1', 'p2']);
  });

  it('keep the work the owner returned, or whose pass the owner rejected', () => {
    expect(
      authorsOf('birch', ['amber', 'p1'], ['birch', 'p3', 'blue'], 'return', ['amber', 'p2']),
    ).toEqual(['p1', 'p2']);
    expect(
      authorsOf(
        'birch',
        ['amber', 'p1'],
        ['birch', 'p3', 'blue', { rejected: true }],
        ['amber', 'p2'],
      ),
    ).toEqual(['p1', 'p2']);
  });
});

const signal = (from: string): FindingSignal => ({
  kind: 'no-progress',
  step: from,
  findings: ['F1'],
  rounds: 2,
});

describe('work repeated because a finding came back', () => {
  const sentBack: readonly Entry[] = [
    ['amber', 'p1', 'onward', { effort: 'medium', session: 's' }],
    ['birch', 'p2', 'red'],
  ];
  const repeatedOf = (stepId: string, entries: readonly Entry[], ...from: readonly string[]) =>
    factsOf(stepId, runOf(...entries), { signals: from.map(signal) }).repeated;

  it('names the agent the work ran with before', () => {
    expect(repeatedOf('amber', sentBack, 'birch')).toEqual({
      previous: { provider: 'p1', model: 'm1', effort: 'medium' },
    });
  });

  it('has no previous agent after a person did it, or for another step', () => {
    expect(repeatedOf('amber', [['amber', 'person'], sentBack[1]!], 'birch')).toEqual({});
    expect(repeatedOf('dune', sentBack, 'birch')).toEqual({});
  });

  it('is not only because the work was sent back often', () => {
    const returned: FindingSignal = { ...signal('birch'), kind: 'returned-repeatedly', rounds: 3 };
    expect(factsOf('amber', runOf(...sentBack), { signals: [returned] }).repeated).toBeUndefined();
  });

  it('reads the attempt before the work was sent back, not one interrupted since', () => {
    const interrupted: Entry = ['amber', 'p1', 'interrupted', { effort: 'high' }];
    expect(repeatedOf('amber', [...sentBack, interrupted], 'birch')?.previous?.effort).toBe(
      'medium',
    );
  });

  it.each<[string, string, readonly Entry[], readonly string[]]>([
    ['no signal', 'amber', sentBack, []],
    ['a signal of another judge', 'amber', sentBack, ['cedar']],
    ['a step that judges', 'cedar', sentBack, ['birch']],
    ['a later result', 'dune', [...sentBack, ['amber', 'p1']], ['birch']],
    ['an owner return since', 'amber', [...sentBack, 'return'], ['birch']],
    ['work returned since', 'dune', [...sentBack, ['amber', 'p1', 'returned']], ['birch']],
    ['a pass', 'dune', [sentBack[0]!, ['birch', 'p2', 'blue']], ['birch']],
    [
      'a rejected result',
      'amber',
      [sentBack[0]!, ['birch', 'p2', 'red', { rejected: true }]],
      ['birch'],
    ],
  ])('is not: %s', (_name, stepId, entries, from) => {
    expect(repeatedOf(stepId, entries, ...from)).toBeUndefined();
  });
});

type Conditions = Readonly<Record<string, Partial<ProviderCondition>>>;
const UNTIL = '2026-12-28T00:00:00.000Z';
const usedUp = { limit: { state: 'used-up', until: UNTIL } } as const;
const near = { limit: { state: 'near' } } as const;
const unknown = { limit: { state: 'unknown' } } as const;
const down = { readiness: 'not-ready' } as const;
const absent = { readiness: 'not-set-up' } as const;
const conditionOf =
  (conditions: Conditions) =>
  (provider: string): ProviderCondition => ({
    readiness: 'ready',
    limit: { state: 'ok' },
    ...conditions[provider],
  });

const recommend = (
  more: Partial<RecommendationFacts>,
  conditions: Conditions = {},
  candidates: Parameters<typeof recommendAgent>[0]['candidates'] = [],
) =>
  recommendAgent({
    facts: { ...factsOf('dune', undefined), ...more },
    candidates,
    condition: conditionOf(conditions),
  });

describe('the agent of a new Session', () => {
  const fresh = { kind: 'fresh' };

  it('is the role’s preferred one, without a reason', () => {
    expect(recommend({})).toEqual({
      session: { preferred: fresh, reuse: [] },
      launch: { archetype: 'maker', provider: 'p1', model: 'm1', effort: 'medium' },
      recommendation: { state: 'recommended', excluded: [] },
    });
  });

  it('is the next one the role lists when the preferred one cannot run or has used its limit', () => {
    const start = recommend({}, { p1: usedUp, p2: down });
    expect(start.launch?.provider).toBe('p3');
    expect(start.recommendation).toEqual({
      state: 'recommended',
      excluded: [
        { provider: 'p1', reason: 'limit-used-up', until: UNTIL },
        { provider: 'p2', reason: 'not-ready' },
      ],
    });
  });

  it('is never one the provider itself stopped, whatever its limits say', () => {
    expect(recommend({}, { p1: { blocked: { until: UNTIL } } }).recommendation?.excluded).toEqual([
      { provider: 'p1', reason: 'provider-limit', until: UNTIL },
    ]);
  });

  it('comes from another provider than the authors, and says so', () => {
    const start = recommend({ authors: ['p1', 'p2'] });
    expect(start.launch?.provider).toBe('p3');
    expect(start.recommendation).toEqual({
      state: 'recommended',
      reason: 'other-than-author',
      excluded: [
        { provider: 'p1', reason: 'author' },
        { provider: 'p2', reason: 'author' },
      ],
    });
  });

  it('is one near its limit only when no other is left; another provider matters more', () => {
    const start = recommend({}, { p1: near });
    expect(start.launch?.provider).toBe('p2');
    expect(start.recommendation?.excluded).toEqual([{ provider: 'p1', reason: 'limit-near' }]);
    expect(recommend({ authors: ['p1', 'p3'] }, { p2: near }).launch?.provider).toBe('p2');
    expect(recommend({}, { p1: near, p2: near, p3: near })).toMatchObject({
      launch: { provider: 'p1' },
      recommendation: { state: 'recommended', excluded: [{ provider: 'p2' }, { provider: 'p3' }] },
    });
  });

  it.each<[string, Partial<RecommendationFacts>, Conditions]>([
    ['its limits are unknown', {}, { p1: unknown }],
    ['its provider is still checked', {}, { p1: { readiness: 'checking' } }],
    [
      'the role names no model',
      { launches: [{ archetype: 'maker', provider: 'p1', model: '' }] },
      {},
    ],
  ])('is a default without a recommendation while %s', (_name, facts, conditions) => {
    const start = recommend({ authors: ['p2'], ...facts }, conditions);
    expect(start.launch?.provider).toBe('p1');
    expect(start.recommendation?.state).toBe('default');
    expect(start.recommendation?.reason).toBeUndefined();
  });

  it.each<[string, Partial<RecommendationFacts>, Conditions]>([
    ['none-suitable', { authors: ['p1'] }, { p2: down, p3: usedUp }],
    ['limits-used-up', {}, { p1: usedUp, p2: { blocked: {} }, p3: down }],
    ['none-available', {}, { p1: down, p2: down, p3: absent }],
  ])('is nobody: %s', (cause, facts, conditions) => {
    const start = recommend(facts, conditions);
    expect(start.launch).toEqual({ archetype: 'maker', provider: '', model: '' });
    expect(start.recommendation).toMatchObject({ state: 'none', cause });
    expect(start.session.preferred).toEqual(fresh);
  });

  it.each<[string, Partial<RecommendationFacts>, Conditions, true | undefined]>([
    ['another agent has only used its limit', { authors: ['p1'] }, { p2: down, p3: usedUp }, true],
    ['its provider stopped it', { authors: ['p1'] }, { p2: { blocked: {} }, p3: down }, true],
    [
      'only another author has used its limit',
      { authors: ['p1', 'p3'] },
      { p2: down, p3: usedUp },
      undefined,
    ],
    [
      'the others cannot run for another reason',
      { authors: ['p1'] },
      { p2: down, p3: down },
      undefined,
    ],
  ])('says whether a reset brings a suitable agent: %s', (_name, facts, conditions, after) => {
    const { recommendation } = recommend(facts, conditions);
    expect(recommendation?.cause).toBe('none-suitable');
    expect(recommendation?.suitableAfterLimit).toBe(after);
  });

  it('names the author among those passed over when only the author could run', () => {
    const start = recommend({ authors: ['p1'] }, { p2: down, p3: usedUp });
    expect(start.recommendation?.excluded).toContainEqual({ provider: 'p1', reason: 'author' });
  });

  it('is the author, unmarked, when nobody else is set up', () => {
    const start = recommend({ authors: ['p1'] }, { p2: absent, p3: absent });
    expect(start.launch?.provider).toBe('p1');
    expect(start.recommendation?.state).toBe('default');
    expect(recommend({ authors: ['p1', 'p2', 'p3'] })).toMatchObject({
      launch: { provider: 'p1' },
      recommendation: { state: 'default' },
    });
  });

  it('is left to the owner for a role that prefers none', () => {
    const { preferredProvider: _none, ...open } = maker;
    const facts = factsOf('dune', undefined, { archetype: open });
    expect(recommend(facts)).toEqual({ session: { preferred: fresh, reuse: [] } });
  });
});

describe('the effort of repeated work', () => {
  const efforts = () => ['low', 'medium', 'high'];
  const effortAfter = (
    previous: { model?: string; effort?: string } | undefined,
    condition: Partial<ProviderCondition> = { efforts },
  ) =>
    recommend(
      { repeated: previous ? { previous: { provider: 'p1', model: 'm1', ...previous } } : {} },
      { p1: condition },
    ).launch?.effort;

  it.each([
    ['one above the previous', { effort: 'medium' }, 'high'],
    ['the highest once reached', { effort: 'high' }, 'high'],
    ['the role’s when the previous was not known', {}, 'medium'],
    [
      'the highest known one when the rank of the previous is not known',
      { effort: 'other' },
      'high',
    ],
    ['the role’s for another model', { model: 'm9', effort: 'medium' }, 'medium'],
    ['the role’s after a person', undefined, 'medium'],
  ])('is %s', (_name, previous, effort) => {
    expect(effortAfter(previous)).toBe(effort);
  });

  it('says that it was raised only when it is above the known previous one', () => {
    const raisedAfter = (previous: { model?: string; effort?: string } | undefined) =>
      recommend(
        { repeated: previous ? { previous: { provider: 'p1', model: 'm1', ...previous } } : {} },
        { p1: { efforts } },
      ).recommendation;

    expect(raisedAfter({ effort: 'medium' })).toEqual({
      state: 'recommended',
      reason: 'repeated-finding',
      raisedEffort: true,
      excluded: [],
    });
    for (const previous of [
      { effort: 'high' },
      { effort: 'other' },
      {},
      { model: 'm9', effort: 'low' },
      undefined,
    ]) {
      expect(raisedAfter(previous)).not.toHaveProperty('raisedEffort');
    }
  });

  it('is the role’s while the order of efforts is not known', () => {
    expect(effortAfter({ effort: 'medium' }, {})).toBe('medium');
  });

  it('is never below the role’s own', () => {
    const launches = [{ archetype: 'maker', provider: 'p1', model: 'm1', effort: 'high' }];
    const repeated = { previous: { provider: 'p1', model: 'm1', effort: 'low' } };
    expect(recommend({ launches, repeated }, { p1: { efforts } }).launch?.effort).toBe('high');
  });
});

describe('the Session', () => {
  const run = runOf(
    ['amber', 'p2', 'onward', { session: 'older' }],
    ['amber', 'p1', 'onward', { session: 'newer' }],
  );
  const candidates = sessionCandidates({ run, definition, step: at('amber'), archetype: maker });
  const listed = ['newer', 'older'];

  it('of the role is the default and says nothing more', () => {
    const start = recommend({}, {}, candidates);
    expect(start.session.preferred).toEqual({ kind: 'reuse', sessionId: 'newer' });
    expect(start.launch?.provider).toBe('p1');
    expect(start.recommendation).toEqual({ state: 'recommended', excluded: [] });
  });

  it('stays the default while its provider waits for a sign-in, or its limits are unknown', () => {
    for (const condition of [down, unknown]) {
      const start = recommend({}, { p1: condition }, candidates);
      expect(start.session.preferred).toEqual({ kind: 'reuse', sessionId: 'newer' });
      expect(start.recommendation).toEqual({ state: 'default', excluded: [] });
    }
  });

  describe('of a provider at its limit', () => {
    const blocked = { blocked: { until: UNTIL } } as const;
    const kept = (sessionId: string) => ({ kind: 'reuse', sessionId });
    const fresh = { kind: 'fresh' };
    const both = ['newer', 'older'];

    it.each<
      [
        string,
        Conditions,
        readonly string[],
        object,
        object,
        string | undefined,
        string | undefined,
      ]
    >([
      // name, conditions, Sessions of this step, default, state, agent of a new one, instead of
      [
        'another of this step can work',
        { p1: usedUp },
        both,
        kept('older'),
        { state: 'recommended' },
        'p2',
        undefined,
      ],
      [
        'it did this step, another that did not can work',
        { p1: usedUp },
        ['newer'],
        kept('newer'),
        { state: 'default' },
        'p2',
        undefined,
      ],
      [
        'blocked, it did this step, another that did not can work',
        { p1: blocked },
        ['newer'],
        kept('older'),
        { state: 'recommended' },
        'p2',
        undefined,
      ],
      [
        'none did this step, another can work',
        { p1: usedUp },
        [],
        kept('older'),
        { state: 'recommended' },
        'p2',
        undefined,
      ],
      [
        'it can work, only an older one at its limit did this step',
        { p2: usedUp },
        ['older'],
        kept('newer'),
        { state: 'recommended' },
        'p1',
        undefined,
      ],
      [
        'another, limits unknown',
        { p1: usedUp, p2: unknown },
        both,
        kept('older'),
        { state: 'default' },
        'p2',
        undefined,
      ],
      [
        'none can, it did this step',
        { p1: usedUp, p2: usedUp },
        both,
        kept('newer'),
        { state: 'default' },
        'p3',
        undefined,
      ],
      [
        'none can, only the older did',
        { p1: usedUp, p2: usedUp },
        ['older'],
        kept('older'),
        { state: 'default' },
        'p3',
        undefined,
      ],
      [
        'the other waits for a sign-in',
        { p1: usedUp, p2: down },
        both,
        kept('newer'),
        { state: 'default' },
        'p3',
        undefined,
      ],
      [
        'none did this step',
        { p1: usedUp, p2: usedUp },
        [],
        fresh,
        { state: 'recommended' },
        'p3',
        'newer',
      ],
      [
        'blocked, it did this step',
        { p1: blocked, p2: blocked },
        both,
        fresh,
        { state: 'recommended' },
        'p3',
        'newer',
      ],
      [
        'blocked, the other did this step',
        { p1: blocked, p2: usedUp },
        both,
        kept('older'),
        { state: 'default' },
        'p3',
        undefined,
      ],
      [
        'nobody can, none did this step',
        { p1: usedUp, p2: usedUp, p3: down },
        [],
        fresh,
        { state: 'none', cause: 'limits-used-up' },
        '',
        undefined,
      ],
    ])('%s', (_name, conditions, stepSessions, preferred, expected, agent, instead) => {
      const start = recommend({ stepSessions }, conditions, candidates);
      expect(start.session.preferred).toEqual(preferred);
      expect(start.session.reuse.map((entry) => entry.sessionId)).toEqual(listed);
      expect(start.recommendation).toMatchObject(expected);
      expect(start.recommendation?.reason).toBeUndefined();
      expect(start.recommendation?.insteadOfSession).toBe(instead);
      expect(start.launch?.provider).toBe(agent);
    });

    it('treats a provider held without a reason as one that is blocked, and tells no limit', () => {
      const held = { readiness: 'held' } as const;
      const other = recommend({ stepSessions: both }, { p1: held }, candidates);
      expect(other.session.preferred).toEqual(kept('older'));
      expect(other.recommendation).toEqual({
        state: 'recommended',
        excluded: [{ provider: 'p1', reason: 'not-ready' }],
      });
      const none = recommend({ stepSessions: both }, { p1: held, p2: held }, candidates);
      expect(none.session.preferred).toEqual(fresh);
      expect(none.launch?.provider).toBe('p3');
      expect(JSON.stringify(none.recommendation)).not.toContain('limit');
    });

    it('names the provider that was passed over, never the one kept', () => {
      expect(recommend({}, { p1: usedUp }, candidates).recommendation?.excluded).toEqual([
        { provider: 'p1', reason: 'limit-used-up', until: UNTIL },
      ]);
      expect(
        recommend({ stepSessions: listed }, { p1: usedUp, p2: usedUp }, candidates).recommendation
          ?.excluded,
      ).toEqual([]);
    });

    it('prefers one at its limit that did this step to a third that can work, not when blocked', () => {
      const three = sessionCandidates({
        run: runOf(
          ['amber', 'p3', 'onward', { session: 'oldest' }],
          ['amber', 'p2', 'onward', { session: 'older' }],
          ['amber', 'p1', 'onward', { session: 'newer' }],
        ),
        definition,
        step: at('amber'),
        archetype: maker,
      });
      const preferred = (p2: Partial<ProviderCondition>) =>
        recommend({ stepSessions: ['older'] }, { p1: blocked, p2 }, three).session.preferred;
      expect(preferred(usedUp)).toEqual(kept('older'));
      expect(preferred(blocked)).toEqual(kept('oldest'));
    });

    it('is never one at its limit whose provider is not ready: it cannot be started by hand', () => {
      const preferred = (p1: Partial<ProviderCondition>) =>
        recommend({ stepSessions: ['newer'] }, { p1: { ...usedUp, ...p1 } }, candidates).session
          .preferred;
      expect(preferred({ readiness: 'checking' })).toEqual(kept('newer'));
      expect(preferred(down)).toEqual(kept('older'));
      expect(preferred(absent)).toEqual(kept('older'));
    });

    it('is one of this step when an agent worked on the step in it', () => {
      expect(factsOf('amber', run).stepSessions).toEqual(['older', 'newer']);
      expect(factsOf('dune', run).stepSessions).toEqual([]);
    });
  });

  it('of a provider the role does not list is the default like any other', () => {
    const other = runOf(['amber', 'p9', 'onward', { session: 'own-choice' }]);
    const start = recommendAgent({
      facts: factsOf('amber', other),
      candidates: sessionCandidates({
        run: other,
        definition,
        step: at('amber'),
        archetype: maker,
      }),
      condition: conditionOf({}),
    });
    expect(start.session.preferred).toEqual({ kind: 'reuse', sessionId: 'own-choice' });
    expect(start.recommendation).toEqual({ state: 'recommended', excluded: [] });
  });

  it('of an author’s provider stays the default of the judge', () => {
    const start = recommend({ authors: ['p1'] }, {}, candidates);
    expect(start.session.preferred).toEqual({ kind: 'reuse', sessionId: 'newer' });
    expect(start.recommendation).toEqual({ state: 'recommended', excluded: [] });
    // The agent of a new one is still another.
    expect(start.launch?.provider).toBe('p2');
  });

  it('is a new one when a finding came back, the others stay listed', () => {
    const start = recommend({ repeated: {} }, {}, candidates);
    expect(start.session.preferred).toEqual({ kind: 'fresh' });
    expect(start.session.reuse.map((entry) => entry.sessionId)).toEqual(listed);
    expect(start.recommendation).toEqual({
      state: 'recommended',
      reason: 'repeated-finding',
      excluded: [],
      insteadOfSession: 'newer',
    });
  });

  it('the definitions refuse is no recommendation, and replaces none that is passed over', () => {
    const refused = candidates.map((entry) =>
      entry.sessionId === 'older' ? { ...entry, refusal: 'session-policy' as const } : entry,
    );
    expect(recommend({}, { p1: usedUp }, refused).session.preferred).toEqual({ kind: 'fresh' });

    const start = recommend({}, {}, refused.slice(1));
    expect(start.session.preferred).toEqual({ kind: 'reuse', sessionId: 'older' });
    expect(start.recommendation).toBeUndefined();
  });

  it('that can never be continued again is passed over as before', () => {
    const start = recommendAgent({
      facts: factsOf('amber', run),
      candidates,
      gone: new Set(['newer']),
      condition: conditionOf({}),
    });
    expect(start.session.preferred).toEqual({ kind: 'reuse', sessionId: 'older' });
  });
});
