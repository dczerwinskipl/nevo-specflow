import { describe, expect, it } from 'vitest';
import type { AgentOption } from '@nevo/specflow-contracts/workflow';
import { createSpecFlowI18n } from '../../../../i18n';
import {
  EARLIER_SESSION_ID,
  SESSION_ID,
  agentOptions,
} from '../../execution/agent/agentStart.stories-support';
import {
  executionLine,
  nextStepActionLabel,
  nextStepActions,
  whoLine,
  type StartableStep,
} from './nextStep';

const t = createSpecFlowI18n('en').t;
const stepWith = (agent: AgentOption, human = false) =>
  ({ step: { id: 'review', title: 'Review' }, agent, human }) as unknown as StartableStep;
const review = stepWith(agentOptions.review);

/** The notice's buttons as the owner reads them, the primary one marked. */
const buttonsOf = (agent: AgentOption, viewed = SESSION_ID) =>
  nextStepActions(stepWith(agent), viewed).map(
    (action) => `${nextStepActionLabel(t, action)}${action.primary ? ' (primary)' : ''}`,
  );

describe('how the next step runs', () => {
  it('names the Task and its context only for a Task’s step', () => {
    expect(executionLine(t, review, 'session-1', true)).toMatch(
      /the Task, the previous step’s hand-off \(its result and files\) and the Task’s context/,
    );
    const forSpecification = executionLine(t, review, 'session-1', false);
    expect(forSpecification).toMatch(
      /the previous step’s hand-off \(its result and files\) and the Specification’s documents/,
    );
    expect(forSpecification).not.toMatch(/Task/);
  });

  it('says this conversation goes on when the workflow prefers the Session in view', () => {
    expect(executionLine(t, stepWith(agentOptions.reuse), SESSION_ID, true)).toMatch(
      /^By default, .* continues this conversation/,
    );
    expect(executionLine(t, stepWith(agentOptions['three-options']), SESSION_ID, true)).toMatch(
      /^By default, .* continues its earlier session/,
    );
  });
});

describe('who does the next step', () => {
  it('is the role, or the role or the owner by hand; never where it works', () => {
    expect(whoLine(t, review)).toBe('Reviewer');
    expect(whoLine(t, stepWith(agentOptions.reuse, true))).toBe('Implementer or manually');
    expect(whoLine(t, stepWith({ kind: 'unavailable', reason: 'not-an-executor' }, true))).toBe(
      'You do this step.',
    );
  });
});

describe('the ways to start the next step (ADR 0030)', () => {
  it('offers one start when only a new Session can be (the author’s is not the reviewer’s)', () => {
    expect(buttonsOf(agentOptions.review)).toEqual(['Run in a new session (primary)']);
    expect(buttonsOf(agentOptions['no-agent'])).toEqual(['Run in a new session (primary)']);
  });

  it('offers a new Session and this one, the preferred one primary and last', () => {
    expect(buttonsOf(agentOptions['fresh-or-current'])).toEqual([
      'Continue here',
      'New session (primary)',
    ]);
    expect(buttonsOf(agentOptions.reuse)).toEqual(['New session', 'Continue here (primary)']);
  });

  it('names a Session other than the one in view as the earlier one', () => {
    expect(buttonsOf(agentOptions['fresh-or-earlier'])).toEqual([
      'New session',
      'Earlier session (primary)',
    ]);
    expect(buttonsOf(agentOptions['fresh-or-current'], 'another-session')).toEqual([
      'Earlier session',
      'New session (primary)',
    ]);
  });

  it('keeps two of three choices, the preferred one and a new Session; the dialog has all three', () => {
    const actions = nextStepActions(stepWith(agentOptions['three-options']), SESSION_ID);
    expect(actions.map((action) => [action.kind, action.selection, action.primary])).toEqual([
      ['fresh', { kind: 'fresh' }, false],
      ['earlier', { kind: 'reuse', sessionId: EARLIER_SESSION_ID }, true],
    ]);
  });

  it.each([
    ['busy now', { available: false, reason: 'session-busy' }],
    ['no longer the role’s own', { available: false, reason: 'session-policy' }],
    ['gone', { available: false, reason: 'session-missing' }],
  ] as const)(
    'offers only a new Session when the preferred one cannot be continued (%s), never it as primary',
    (_, refusal) => {
      const option = agentOptions['reuse-busy'];
      const session = option.kind === 'available' ? option.session! : undefined;
      const refused = {
        ...option,
        session: { ...session!, reuse: session!.reuse.map((entry) => ({ ...entry, ...refusal })) },
      } as AgentOption;
      expect(buttonsOf(refused)).toEqual(['Run in a new session (primary)']);
    },
  );

  it('makes a new Session primary when the preferred Session is lost, the other one beside it', () => {
    const option = agentOptions['three-options'];
    const session = option.kind === 'available' ? option.session! : undefined;
    const refused = {
      ...option,
      session: {
        ...session!,
        reuse: session!.reuse.map((entry) =>
          entry.source === 'group' ? { ...entry, available: false, reason: 'session-busy' } : entry,
        ),
      },
    } as AgentOption;
    expect(buttonsOf(refused)).toEqual(['Continue here', 'New session (primary)']);
  });

  it('does not offer a new Session that cannot start beside one that can be continued', () => {
    const option = agentOptions.reuse;
    const session = option.kind === 'available' ? option.session! : undefined;
    expect(buttonsOf({ ...option, session: { ...session!, canStartFresh: false } })).toEqual([
      'Continue here (primary)',
    ]);
  });

  it('preselects the current Session for Continue here, not the group’s', () => {
    const currentOnly = nextStepActions(stepWith(agentOptions['fresh-or-current']), SESSION_ID);
    expect(currentOnly.find((action) => action.kind === 'here')?.selection).toEqual({
      kind: 'reuse',
      sessionId: SESSION_ID,
    });
  });
});

describe('the notice offers only starts that are available (ADR 0030)', () => {
  const PREFERRED = 's-group';
  const OTHER = 's-other';
  const entry = (sessionId: string, available: boolean, source: 'current' | 'group') => ({
    sessionId,
    source,
    origin: { step: 'implement', stepTitle: 'Implementation', attempt: 1 },
    available,
    ...(available ? {} : { reason: 'session-busy' as const }),
    launch: { archetype: 'implementer', provider: 'claude', model: 'opus' },
  });
  const optionWith = (
    preferred: 'fresh' | 'available' | 'unavailable',
    other: boolean,
    fresh: boolean,
  ): AgentOption => ({
    kind: 'available',
    launch: { archetype: 'implementer', provider: 'claude', model: 'opus' },
    baseline: 'unchecked',
    session: {
      preferred:
        preferred === 'fresh' ? { kind: 'fresh' } : { kind: 'reuse', sessionId: PREFERRED },
      canStartFresh: fresh,
      canReuseCurrent: other,
      reuse: [
        ...(other ? [entry(OTHER, true, 'current')] : []),
        ...(preferred === 'fresh' ? [] : [entry(PREFERRED, preferred === 'available', 'group')]),
      ],
    },
  });
  // [preferred, another Session to continue, a new Session can start] → the buttons, primary last.
  it.each([
    ['fresh', false, true, ['Run in a new session (primary)']],
    ['fresh', false, false, ['Run in a new session (primary)']],
    ['fresh', true, true, ['Earlier session', 'New session (primary)']],
    ['fresh', true, false, ['Earlier session (primary)']],
    ['available', false, true, ['New session', 'Earlier session (primary)']],
    ['available', false, false, ['Earlier session (primary)']],
    ['available', true, true, ['New session', 'Earlier session (primary)']],
    ['available', true, false, ['Earlier session (primary)']],
    ['unavailable', false, true, ['Run in a new session (primary)']],
    ['unavailable', false, false, ['Run in a new session (primary)']],
    ['unavailable', true, true, ['Earlier session', 'New session (primary)']],
    ['unavailable', true, false, ['Earlier session (primary)']],
  ] as const)(
    'preferred %s, another Session to continue: %s, a new Session can start: %s',
    (preferred, other, fresh, buttons) => {
      const option = optionWith(preferred, other, fresh);
      expect(buttonsOf(option, 'viewed-elsewhere')).toEqual(buttons);
      // Every button but the dialog-explains fallback names a start that is available now.
      const session = option.kind === 'available' ? option.session! : undefined;
      for (const action of nextStepActions(stepWith(option), 'viewed-elsewhere')) {
        if (action.selection.kind === 'reuse') {
          const { sessionId } = action.selection;
          expect(
            session!.reuse.find((candidate) => candidate.sessionId === sessionId)?.available,
          ).toBe(true);
        }
      }
    },
  );

  it('continues the other Session, never a lost preferred one, when no new Session can start', () => {
    const actions = nextStepActions(stepWith(optionWith('unavailable', true, false)), OTHER);
    expect(actions).toEqual([
      { kind: 'here', selection: { kind: 'reuse', sessionId: OTHER }, primary: true },
    ]);
  });

  it('offers a new Session first and the Session in view beside it when the preferred one is lost', () => {
    // A return to the implementer, whose Session is busy; the owner is in the reviewer's Session.
    const actions = nextStepActions(stepWith(optionWith('unavailable', true, true)), OTHER);
    expect(actions).toEqual([
      { kind: 'here', selection: { kind: 'reuse', sessionId: OTHER }, primary: false },
      { kind: 'fresh', selection: { kind: 'fresh' }, primary: true },
    ]);
  });

  it('describes in the preview the start the notice offers first, which is available', () => {
    const lost = stepWith(optionWith('unavailable', true, false));
    expect(executionLine(t, lost, OTHER, true)).toBe(
      executionLine(t, stepWith(agentOptions.reuse), SESSION_ID, true),
    );
    expect(executionLine(t, stepWith(optionWith('unavailable', true, true)), OTHER, true)).toBe(
      executionLine(t, stepWith(optionWith('fresh', false, true)), OTHER, true),
    );
  });
});
