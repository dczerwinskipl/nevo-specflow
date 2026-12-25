import { describe, expect, it, vi } from 'vitest';
import type { Automation, AutomationTaskOption } from '@nevo/specflow-contracts/automation';
import { createSpecFlowI18n } from '../../../../i18n';
import { automationRowCommands, automationRowView, type AutomationSituation } from './presentation';
import { choiceToSave, leftToOwnerOf, queuedOf, withoutChosenMissing } from './automationModel';

const { t } = createSpecFlowI18n('en');
const polish = createSpecFlowI18n('pl').t;

const automation = (fields: Partial<Automation> = {}): Automation => ({
  specId: 'spec-1',
  revision: 4,
  state: 'on',
  tasks: ['T-1', 'T-2', 'T-3', 'T-4', 'T-5', 'T-6'],
  needsYou: [],
  queued: [],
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

  it('names what stopped it, without the reset time', () => {
    const limit = situation({ standing: standing('stopped', 'provider-limit', 'T-1') });
    expect(text(limit)).toBe('Usage limit stopped automation · 2 of 6 chosen tasks done');
    expect(buttons(limit)).toEqual([]);
    expect(text(situation({ standing: standing('stopped', 'agent-unavailable') }))).toBe(
      'An unavailable agent stopped automation · 2 of 6 chosen tasks done',
    );
  });

  it('says that it goes on by itself after the specification could not be read', () => {
    const unread = situation({ standing: standing('stopped', 'look-failed') });
    expect(text(unread)).toBe(
      'Automation is waiting: the specification could not be read · 2 of 6 chosen tasks done · SpecFlow tries again in about a minute',
    );
    expect(buttons(unread)).toEqual(['Pause automation']);
    expect(
      automationRowCommands(t, unread, actions, false).commands.map(({ label }) => label),
    ).toContain('Continue automation');
  });

  it('is never empty for a cause it does not know', () => {
    const unknown = situation({ standing: standing('stopped', 'newer', 'T-1') });
    expect(text(unknown)).toBe(
      'Automation has stopped · 2 of 6 chosen tasks done · the cause is not known; continuing makes SpecFlow check again',
    );
    expect(buttons(unknown)).toEqual(['Continue automation']);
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
    expect(text(situation({ standing: standing('waiting', 'agent-outcome-unknown') }))).toMatch(
      /^Automation waits for you · .*check its outcome/,
    );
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
    expect(buttons(one)).toEqual(['Add and start this task']);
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
    expect(buttons(several)).toEqual(['Choose tasks…']);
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
  const queued = (kind: string, cause?: string, source?: string) => [
    ...queuedOf(automation({ queued: ['T-1'], standing: standing(kind, cause, source) })),
  ];

  it('gives their start back where only the owner can go on, and no Task says why', () => {
    expect(queued('running')).toEqual(['T-1']);
    expect(queued('stopped', 'agent-unavailable')).toEqual([]);
    expect(queued('stopped', 'provider-limit')).toEqual([]);
    expect(queued('stopped', 'newer')).toEqual([]);
    expect(queued('stopped', 'agent-outcome-unknown')).toEqual([]);
    expect(queued('stopped', 'agent-outcome-unknown', 'T-3')).toEqual(['T-1']);
    // The Task of the stopped agent has the way on; the unread Specification is read again.
    expect(queued('stopped', 'provider-limit', 'T-3')).toEqual(['T-1']);
    expect(queued('stopped', 'look-failed')).toEqual(['T-1']);
    expect(queued('waiting', 'newer')).toEqual(['T-1']);
  });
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
