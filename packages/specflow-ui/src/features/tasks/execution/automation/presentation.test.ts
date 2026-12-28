import { describe, expect, it, vi } from 'vitest';
import type { Automation, AutomationTaskOption } from '@nevo/specflow-contracts/automation';
import { createSpecFlowI18n } from '../../../../i18n';
import { automationRowCommands, automationRowView, type AutomationSituation } from './presentation';
import {
  choiceToSave,
  leftToOwnerOf,
  needsOwnerOf,
  startsItselfOf,
  withoutChosenMissing,
} from './automationModel';

const { t } = createSpecFlowI18n('en');
const polish = createSpecFlowI18n('pl').t;

const automation = (fields: Partial<Automation> = {}): Automation => ({
  specId: 'spec-1',
  revision: 4,
  state: 'on',
  tasks: ['T-1', 'T-2', 'T-3', 'T-4', 'T-5', 'T-6'],
  needsYou: [],
  queued: [],
  starts: 0,
  missing: [],
  progress: { completed: 2, total: 6 },
  capabilities: { manage: true },
  ...fields,
});
const standing = (kind: string, cause?: string, source?: string) =>
  ({ number: 1, since: 'now', kind, cause, source }) as unknown as NonNullable<
    Automation['standing']
  >;
const situation = (fields: Partial<Automation>, more: Partial<AutomationSituation> = {}) => ({
  automation: automation(fields),
  agentWorks: false,
  requestOpen: false,
  waiting: true,
  ...more,
});
const option = (taskId: string, fields: Partial<AutomationTaskOption> = {}) => ({
  taskId,
  title: `Task ${taskId}`,
  waitsFor: [],
  ...fields,
});
const text = (input: AutomationSituation, translate = t) => {
  const view = automationRowView(translate, input);

  return view && [view.title, ...view.facts].join(' · ');
};

const nothing = vi.fn();
const actions = {
  pause: nothing,
  resume: nothing,
  off: nothing,
  dismiss: nothing,
  add: nothing,
  choose: nothing,
  openTask: nothing,
};
const buttons = (input: AutomationSituation) =>
  automationRowCommands(t, input, actions, false)
    .commands.filter(({ inMenu }) => !inMenu)
    .map(({ label }) => label);

describe('the row of automation', () => {
  it('says that it is on, also before the first look, and nothing while it is off', () => {
    expect(text(situation({}))).toBe('Automation is on · 2 of 6 chosen tasks done');
    expect(text(situation({}), polish)).toBe(
      'Automatyzacja działa · ukończono 2 z 6 wybranych zadań',
    );
    expect(text(situation({ state: 'off', standing: standing('finished') }))).toBeUndefined();
    expect(buttons(situation({}))).toEqual(['Pause automation']);
  });

  it('says that its settings could not be read, never that it is off', () => {
    const lost: Partial<Automation> = {
      revision: 0,
      state: 'unreadable',
      tasks: [],
      progress: { completed: 0, total: 0 },
    };
    const damaged = situation({ ...lost, unreadable: 'damaged' });
    expect(text(damaged)).toBe(
      'Automation is not running: its settings could not be read · Choose the tasks again and switch automation on.',
    );
    expect(text(damaged, polish)).toBe(
      'Automatyzacja nie działa: nie udało się odczytać jej ustawień · Wybierz zadania jeszcze raz i włącz automatyzację.',
    );
    expect(buttons(damaged)).toEqual(['Choose tasks…']);
    // Away from the Tasks nothing can be chosen, and a viewer cannot do it.
    const title = 'Automation is not running: its settings could not be read';
    expect(text({ ...damaged, waiting: false })).toBe(title);
    expect(buttons({ ...damaged, waiting: false })).toEqual([]);
    expect(
      text(situation({ ...lost, unreadable: 'damaged', capabilities: { manage: false } })),
    ).toBe(title);

    const notRead = situation({ ...lost, unreadable: 'read-failed' });
    expect(text(notRead)).toBe(`${title} · SpecFlow tries again in about a minute`);
    expect(automationRowCommands(t, notRead, actions, false)).toEqual({
      leads: false,
      commands: [],
    });
  });

  it('names what stopped it, without the reset time', () => {
    const limit = situation({ standing: standing('stopped', 'provider-limit', 'T-1') });
    expect(text(limit)).toBe('Usage limit stopped automation · 2 of 6 chosen tasks done');
    expect(buttons(limit)).toEqual(['Pause automation']);
    expect(text(situation({ standing: standing('stopped', 'agent-unavailable') }))).toBe(
      'An unavailable agent stopped automation · 2 of 6 chosen tasks done · SpecFlow checks it again every few minutes',
    );
  });

  it.each(['agent-unavailable', 'provider-limit'])(
    'does not let the check lead when SpecFlow makes it by itself: %s',
    (cause) => {
      const stopped = situation({ standing: standing('stopped', cause) });
      expect(buttons(stopped)).toEqual(['Check now', 'Pause automation']);
      expect(automationRowCommands(t, stopped, actions, false).leads).toBe(false);
    },
  );

  it('says what the one start left to the owner does, and counts several Tasks', () => {
    const waiting = { standing: standing('waiting', 'tasks-need-you') };
    const needsYou = [{ taskId: 'T-1', cause: 'owner-action' as const }];
    const one = situation({ ...waiting, needsYou }, { ownStart: true });
    expect(text(one)).toMatch(/ done · waits for you to do one step$/);
    expect(text(one, polish)).toMatch(/ · czeka, aż wykonasz jeden krok$/);
    expect(text(situation({ ...waiting, needsYou }))).toMatch(/ done · 1 task needs you$/);
  });

  it('says that it goes on by itself after the specification could not be read', () => {
    const unread = situation({ standing: standing('stopped', 'look-failed') });
    expect(text(unread)).toBe(
      'Automation is waiting: the specification could not be read · 2 of 6 chosen tasks done · SpecFlow tries again in about a minute',
    );
    expect(buttons(unread)).toEqual(['Pause automation']);
    expect(
      automationRowCommands(t, unread, actions, false).commands.map(({ label }) => label),
    ).toContain('Check now');
  });

  it('waits for an unfinished Git operation as for any other wait, not as a problem', () => {
    const waiting = situation({ standing: standing('waiting', 'git-operation-in-progress') });
    expect(automationRowView(t, waiting)?.look).toBe('pending');
    // The line above the row names the operation.
    expect(text(waiting)).toBe('Automation is waiting · 2 of 6 chosen tasks done');
    expect(buttons(waiting)).toEqual(['Pause automation']);
  });

  it('offers nothing the Runtime refuses while a Git operation holds the starts, and leads nowhere', () => {
    const during = (fields: Partial<Automation>, more: Partial<AutomationSituation> = {}) => {
      const [held, free] = [true, false].map((startsHeld) =>
        automationRowCommands(t, situation(fields, { ...more, startsHeld }), actions, false),
      );
      const kept = held!.commands.map(({ id }) => id);

      return {
        kept,
        left: free!.commands.flatMap(({ id }) => (kept.includes(id) ? [] : [id])),
        leads: held!.leads,
      };
    };

    const list = { kept: ['pause', 'change', 'off'], leads: false };
    expect(during({ state: 'paused', pausedBy: 'owner' })).toEqual({
      kept: ['change', 'off'],
      left: ['resume'],
      leads: false,
    });
    expect(during({ standing: standing('stopped', 'unknown') })).toEqual({
      ...list,
      left: ['check'],
    });
    expect(during({ standing: standing('stopped', 'look-failed') })).toEqual({
      ...list,
      left: ['check'],
    });
    expect(
      during(
        { standing: standing('cannot-go-on'), missing: ['T-9'] },
        { options: [option('T-9')] },
      ),
    ).toEqual({ ...list, left: ['add'] });
    expect(
      during({ state: 'off', standing: standing('finished') }, { options: [option('T-9')] }),
    ).toEqual({ kept: ['chooseMore'], left: ['dismiss'], leads: false });
    expect(during({ state: 'paused', pausedBy: 'specification-returned' })).toEqual({
      kept: ['choose', 'off'],
      left: [],
      leads: false,
    });
  });

  it('is never empty for a cause it does not know', () => {
    const unknown = situation({ standing: standing('stopped', 'newer', 'T-1') });
    expect(text(unknown)).toBe(
      'Automation has stopped · 2 of 6 chosen tasks done · the cause is not known; SpecFlow can check again',
    );
    expect(buttons(unknown)).toEqual(['Check now', 'Pause automation']);
    expect(automationRowCommands(t, unknown, actions, false).leads).toBe(true);
    expect(text(situation({ standing: standing('waiting', 'newer') }))).toMatch(
      /^Automation is waiting · /,
    );
  });

  it('says what needs the owner, and with an open request not that the others go on', () => {
    const needsYou = [{ taskId: 'T-1', cause: 'findings-repeat' as const }];
    const running = { needsYou, standing: standing('running') };
    expect(text(situation(running))).toMatch(/ · 1 chosen task needs you, the others go on$/);
    expect(text(situation({ ...running, needsYou: [...needsYou, ...needsYou] }), polish)).toMatch(
      / · 2 wybrane zadania czekają na ciebie, reszta idzie dalej$/,
    );
    expect(text(situation(running, { requestOpen: true, agentWorks: true }))).toMatch(
      / done · after the agent finishes, next steps may wait for your decision$/,
    );
    expect(text(situation(running, { requestOpen: true }))).toMatch(/ done$/);
  });

  it('does not show an unknown outcome as an ordinary wait', () => {
    // The title says who is next; the agent's own row says what to do, so it is not repeated here.
    for (const kind of ['waiting', 'stopped']) {
      const unknown = situation({ standing: standing(kind, 'agent-outcome-unknown', 'T-1') });
      expect(automationRowView(t, unknown)?.look).toBe('waits');
      expect(text(unknown)).toBe('Automation waits for you · 2 of 6 tasks');
    }
  });

  it('adds one missing Task by its button and leads to the panel for several', () => {
    const options = [
      option('T-1', { waitsFor: ['T-8'] }),
      option('T-2', { waitsFor: ['T-1'] }),
      option('T-3', { waitsFor: ['T-9'] }),
      option('T-8'),
      option('T-9'),
    ];
    const one = situation(
      { tasks: ['T-1', 'T-2'], missing: ['T-8'], standing: standing('cannot-go-on') },
      { options },
    );
    expect(text(one)).toBe(
      'Automation cannot go on · 2 chosen tasks need Task T-8, which is not chosen.',
    );
    expect(buttons(one)).toEqual(['Add and start this task', 'Pause automation']);
    const several = situation(
      {
        tasks: ['T-1', 'T-2', 'T-3'],
        missing: ['T-8', 'T-9'],
        standing: standing('cannot-go-on'),
      },
      { options },
    );
    expect(text(several)).toBe(
      'Automation cannot go on · 3 chosen tasks need 2 tasks that are not chosen.',
    );
    expect(buttons(several)).toEqual(['Choose tasks…', 'Pause automation']);
  });

  it('says that it is pausing while a start can still end in a working agent', () => {
    const paused = { state: 'paused', pausedBy: 'owner' } as const;
    const pausing = situation({ ...paused, starting: true });
    expect(text(pausing)).toBe(
      'Pausing automation · 2 of 6 chosen tasks done · one agent may still start, no further steps will',
    );
    expect(text(pausing, polish)).toBe(
      'Wstrzymywanie automatyzacji · ukończono 2 z 6 wybranych zadań · agent może jeszcze wystartować, kolejne kroki już nie',
    );
    expect(buttons(pausing)).toEqual(['Continue automation']);
    // It leads only once the pause is complete.
    expect(automationRowCommands(t, pausing, actions, false).leads).toBe(false);
    expect(automationRowCommands(t, situation(paused), actions, false).leads).toBe(true);
    expect(text(situation(paused, { agentWorks: true }))).toBe(
      'Automation is paused · 2 of 6 chosen tasks done · the current agent finishes its step, automation starts no further ones',
    );
    expect(text(situation(paused))).toBe(
      'Automation is paused · 2 of 6 chosen tasks done · automation starts no further steps',
    );
  });

  it.each([
    ['running'],
    ['waiting', 'agent-asks', 'T-1'],
    ['waiting', 'decision-request', 'note'],
    ['waiting', 'checkout-busy'],
    ['waiting', 'tasks-need-you'],
    ['waiting', 'agent-outcome-unknown', 'T-1'],
    ['waiting', 'newer'],
    ['stopped', 'provider-limit', 'T-1'],
    ['stopped', 'provider-limit'],
    ['stopped', 'agent-unavailable'],
    ['stopped', 'agent-stopped', 'T-1'],
    ['stopped', 'look-failed'],
    ['stopped', 'newer'],
    ['cannot-go-on'],
  ])('has Pause in view while it is on: %s %s', (kind, cause?, source?) => {
    expect(buttons(situation({ standing: standing(kind, cause, source) }))).toContain(
      'Pause automation',
    );
  });

  it('asks nothing of the owner once it finished', () => {
    const finished = situation({
      state: 'off',
      standing: standing('finished'),
      progress: { completed: 6, total: 6 },
    });
    expect(text(finished)).toBe('Automation has finished · 6 of 6 chosen tasks done');
    expect(automationRowCommands(t, finished, actions, false).leads).toBe(false);
  });

  it('asks to check the choice after a return of the specification', () => {
    const returned = { state: 'paused', pausedBy: 'specification-returned' } as const;
    expect(text(situation(returned, { waiting: false, step: 'Solution' }))).toBe(
      'Automation is paused · The specification went back to Solution. When its tasks are ready again, check your choice and switch automation on.',
    );
    expect(buttons(situation(returned, { waiting: false }))).toEqual([]);
    expect(buttons(situation(returned))).toEqual(['Choose tasks…']);
  });
});

describe('the Tasks automation starts itself', () => {
  const T = ['T-1', 'T-2'];
  const own = (kind: string, cause?: string, source?: string) => [
    ...startsItselfOf(automation({ tasks: T, standing: standing(kind, cause, source) })),
  ];

  it('are all chosen ones, whatever the last look found queued, but those left to the owner', () => {
    expect(own('running')).toEqual(T);
    const needsYou = [{ taskId: 'T-2', cause: 'owner-action' as const }];
    const running = automation({ tasks: T, needsYou, standing: standing('running') });
    expect([...startsItselfOf(running)]).toEqual(['T-1']);
    // Not looked yet: what the owner was left before says nothing about this choice.
    expect([...startsItselfOf(automation({ tasks: T, needsYou }))]).toEqual(T);
    expect([...startsItselfOf({ ...running, state: 'paused' })]).toEqual([]);
  });

  it.each([
    'agent-unavailable',
    'provider-limit',
    'agent-outcome-unknown',
    'not-allowed',
    'start-refused',
    'newer',
  ])('are none while it stopped with %s, which the owner gets past with a start', (cause) => {
    expect(own('stopped', cause)).toEqual([]);
  });

  it.each([
    // The Task of the stopped agent has the way on.
    ['stopped', 'provider-limit', 'T-3'],
    ['stopped', 'agent-outcome-unknown', 'T-3'],
    ['stopped', 'agent-stopped', 'T-3'],
    ['stopped', 'attempt-commit-failed', 'T-3'],
    // It is read again by itself.
    ['stopped', 'look-failed'],
    // A start by hand is refused too.
    ['stopped', 'uncommitted-changes'],
    // It goes on by itself, or after an answer that has its own row.
    ['waiting', 'checkout-busy'],
    ['waiting', 'agent-limit'],
    ['waiting', 'provider-checking'],
    ['waiting', 'decision-request', 'note'],
    ['waiting', 'newer'],
  ])('stay its own while it is %s with %s', (kind, cause, source?) => {
    const standingStill = { tasks: T, queued: T, standing: standing(kind, cause, source) };
    expect([...startsItselfOf(automation(standingStill))]).toEqual(T);
  });

  it('leaves out one the look did not queue: it waits for the decision on another Task', () => {
    const waiting = { tasks: T, queued: ['T-1'], standing: standing('waiting', 'tasks-need-you') };
    expect([...startsItselfOf(automation(waiting))]).toEqual(['T-1']);
  });
});

describe('the Tasks left to the owner', () => {
  const left = (cause: string, attention: Parameters<typeof needsOwnerOf>[0] = []) => [
    ...needsOwnerOf(
      attention,
      automation({
        needsYou: [{ taskId: 'T-1', cause: cause as 'owner-action' }],
        standing: standing('waiting', 'tasks-need-you'),
      }),
    ),
  ];

  it('stand in Needs you once: by themselves unless another row there shows them', () => {
    expect(left('owner-action')).toEqual(['T-1']);
    expect(left('agent-not-chosen')).toEqual(['T-1']);
    // The item of a ready step shows as its row in Next, so it is no other row.
    expect(left('owner-action', [{ code: 'owner-action', targetId: 'T-1' }])).toEqual(['T-1']);
    expect(
      left('gates-unsatisfied', [{ code: 'entry-gate-unsatisfied', targetId: 'T-1' }]),
    ).toEqual([]);
    expect(left('decision-request')).toEqual([]);
  });
});

it('says that a decision was not carried out, and that the owner goes on', () => {
  const said = text(
    situation({ standing: standing('waiting', 'decision-not-carried-out', 'note') }),
  );
  expect(said).toContain('decision');
  expect(said).not.toContain('decision-not-carried-out');
});

it('says that an unavailable agent is checked again, unless it was stopped in its step', () => {
  const said = (source?: string) =>
    text(situation({ standing: standing('stopped', 'agent-unavailable', source) }));
  expect(said()).toContain('SpecFlow checks it again every few minutes');
  expect(said('T-3')).not.toContain('checks it again');
});

describe('the choice', () => {
  it('forgets a missing Task that was just chosen', () => {
    expect(
      withoutChosenMissing(
        automation({ tasks: ['T-1'], missing: ['T-1', 'T-2'], standing: standing('cannot-go-on') }),
      ),
    ).toEqual(automation({ tasks: ['T-1'], missing: ['T-2'], standing: standing('cannot-go-on') }));
  });

  it('keeps the completed Tasks of a running choice, not of a new one', () => {
    const options = [option('T-1', { unavailable: 'closed' }), option('T-2')];
    const chosen = new Set(['T-2']);
    const running = automation({ tasks: ['T-1'] });
    expect(choiceToSave(running, options, chosen)).toEqual(['T-1', 'T-2']);
    expect(choiceToSave({ ...running, state: 'off' }, options, chosen)).toEqual(['T-2']);
  });

  it('leaves a Task that was sent back too often to its row in Needs you', () => {
    const signal = (kind: string) => [{ kind, step: 'review', findings: [], rounds: 3 }] as never;
    const items = [
      { code: 'findings-repeat', targetId: 'T-1', findingSignals: signal('returned-repeatedly') },
      { code: 'findings-repeat', targetId: 'T-2', findingSignals: signal('no-progress') },
    ];
    expect([...leftToOwnerOf(items, undefined)]).toEqual(['T-1']);
    expect([
      ...leftToOwnerOf(
        items,
        automation({ needsYou: [{ taskId: 'T-2', cause: 'findings-repeat' }] }),
      ),
    ]).toEqual(['T-1', 'T-2']);
  });
});
