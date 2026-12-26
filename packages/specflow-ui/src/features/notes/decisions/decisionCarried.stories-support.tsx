import type { AgentNoteEntry, DecisionCarrier } from '@nevo/specflow-contracts/documents';
import type { WorkflowActionProjection, WorkflowActor } from '@nevo/specflow-contracts/workflow';
import type { ControlCenterSource } from '../../tasks/overview/ControlCenterApp.stories-support';
import { agentAttemptProjection } from '../../tasks/execution/agent/agentAttempt.stories-support';
import { specificationWorkflowProjection } from '../../tasks/execution/projections.stories-support';
import {
  AutomationScreen,
  type AutomationFixture,
} from '../../tasks/execution/automation/automation.stories-support';
import {
  SpecificationNowScreen,
  scenarioReads,
  type Scenario,
} from '../../tasks/execution/now/SpecificationNow.stories-support';
import {
  asksOwner,
  awaitingDecisionNote,
  carriedBy,
  createFixtureAgentNotesApi,
  decidedDecisionNote,
  decisionFactsOf,
  openNote,
  recommending,
} from '../page/noteEntries.stories-support';

/*
 * One decision request of the "Single sign-on" Specification beside its Tasks and automation: before
 * the decision (with what its agent recommends), and after it by who carries it out. Only the Runtime
 * is a fake.
 */

const TEXT = {
  pl: {
    question: 'Wygasłe zaproszenie: 404 czy 410?',
    another: 'Ile dni jest ważne zaproszenie?',
    reason: 'Zadanie każe zwracać 404, a zatwierdzony projekt 410.',
    body: 'Testy odbioru zadania sprawdzają dziś 404. Projekt opisuje 410 w części o zaproszeniach, razem z tekstem dla użytkownika.',
    instruction: 'Popraw zadanie na 410.',
    givenBack:
      'Projekt nie podaje tekstu dla użytkownika. Opisuje tylko kod odpowiedzi, a zadanie wymaga też komunikatu na stronie zaproszenia.',
    stay: 'Dodaj osobne zadanie na odpowiedź 410.',
    stayWhy: 'Zmiana jest mała i nie rusza projektu.',
    long: 'Dodaj osobne zadanie, w którym wygasłe zaproszenie zwraca 410 razem z krótkim komunikatem dla użytkownika i przyciskiem do poproszenia o nowe. Zadanie o ekranie zaproszenia zostaw przy obecnych testach, ale dopisz w nim, że kod odpowiedzi zmieni się w następnym zadaniu. Zaproszenia już użyte i odwołane niech dalej zwracają 404, bo nie mówimy, że kiedyś istniały. Na koniec popraw opis punktu końcowego w dokumentacji i dodaj po jednym teście na każdy z trzech przypadków: wygasłe, użyte i odwołane.',
    longWhy:
      'Projekt opisuje już tę odpowiedź, więc nic w nim się nie zmienia. Osobne zadanie nie zatrzymuje pracy, która jest prawie gotowa, a oba kody da się sprawdzić niezależnie.',
    step: 'Opisz w projekcie odpowiedź 410.',
    stepWhy: 'Projekt nie mówi, co widzi użytkownik.',
    steps: ['Wymagania', 'Projekt', 'Podział na zadania'],
  },
  en: {
    question: 'Expired invitation: 404 or 410?',
    another: 'How many days is an invitation valid?',
    reason: 'The task says 404, the approved design says 410.',
    body: 'The acceptance tests of the task check 404 today. The design describes 410 in the part about invitations, with the text for the user.',
    instruction: 'Change the task to 410.',
    givenBack:
      'The design has no text for the user. It describes the response code only, and the task also needs a message on the invitation page.',
    stay: 'Add a separate task for the 410 response.',
    stayWhy: 'The change is small and leaves the design as it is.',
    long: 'Add a separate task in which an expired invitation returns 410 with a short message for the user and a button that asks for a new one. Leave the invitation screen task on its current tests, but note in it that the response code changes in the next task. Used and revoked invitations keep returning 404, because we do not say that they ever existed. Finally correct the endpoint description in the documentation and add one test for each of the three cases: expired, used and revoked.',
    longWhy:
      'The design describes this response already, so nothing in it changes. A separate task does not hold up work that is almost done, and both codes can be checked on their own.',
    step: 'Describe the 410 response in the design.',
    stepWhy: 'The design does not say what the user sees.',
    steps: ['Requirements', 'Design', 'Task breakdown'],
  },
} as const;

type Locale = keyof typeof TEXT;

const SESSION = 'session-carries-out';
const agentOfDecision = (state: 'working' | 'asks'): DecisionCarrier => ({
  kind: 'session',
  state,
  startedBy: 'automation',
  sessionId: SESSION,
  provider: 'codex',
  startedAt: new Date(Date.now() - 4 * 60_000).toISOString(),
});
const automation: DecisionCarrier = { kind: 'automation' };
const owner = (
  reason: Extract<DecisionCarrier, { kind: 'owner' }>['reason'],
  facts: { readonly step?: string; readonly title?: string; readonly sessionId?: string } = {},
): DecisionCarrier => ({
  kind: 'owner',
  reason,
  ...facts,
});

/** The one who looks at the screen: Now says "you". */
const owningPerson: WorkflowActor = {
  class: 'human',
  details: { actorId: 'runtime:trusted-local', trust: 'local' },
};

/** The step the Specification is at, instead of its wait for the Tasks. */
function atStep(
  kind: 'awaiting-confirmation' | 'active',
): Pick<WorkflowActionProjection, 'position' | 'actions'> {
  const { position, actions } =
    kind === 'active'
      ? specificationWorkflowProjection('tasks-open')
      : agentAttemptProjection('confirmation');

  return {
    position:
      position.kind === 'active'
        ? { ...position, attempt: { ...position.attempt, actor: owningPerson } }
        : position,
    actions,
  };
}

const RUNNING: AutomationFixture = { standing: { kind: 'running' } };
const OFF: AutomationFixture = { state: 'off', tasks: [] };

/** An agent holds the checkout: that of the decision, or of another Task. */
const held = (sessionId: string, title: string): WorkflowActionProjection['checkoutHold'] => ({
  kind: 'agent-working',
  subject: { specId: 'sso', title },
  sessionId,
});
const taskHeld = held('session-t-03', 'Sign-in button and provider redirect');

const states = {
  /** Automation carries it out before the next Task; a Task's agent works now. */
  next: {
    carrier: automation,
    scenario: 'automationDecision',
    automation: RUNNING,
    hold: taskHeld,
  },
  /** The agent of the next step carries it out. */
  step: {
    carrier: { kind: 'step', step: 'solution', title: 'Solution' },
    scenario: 'automationOffDecision',
    automation: OFF,
  },
  working: {
    carrier: agentOfDecision('working'),
    scenario: 'automationBetween',
    automation: RUNNING,
    hold: held(SESSION, 'Expired invitation'),
  },
  asks: {
    carrier: agentOfDecision('asks'),
    scenario: 'automationBetween',
    automation: { standing: { kind: 'waiting', cause: 'agent-asks', source: 'note' } },
    hold: held(SESSION, 'Expired invitation'),
  },
  start: {
    carrier: owner('automation-off'),
    scenario: 'automationOffDecision',
    automation: OFF,
  },
  /** Just decided: the workspace, read later, still asks for it, and for another request. */
  'just-decided': {
    carrier: owner('automation-off'),
    scenario: 'automationOffDecision',
    automation: OFF,
    behind: true,
  },
  /** The agent that asked could not be started: the owner chooses one. */
  'no-agent': {
    carrier: owner('no-agent'),
    scenario: 'automationOffDecision',
    automation: {
      standing: { kind: 'waiting', cause: 'decision-not-carried-out', source: 'note' },
    },
  },
  /** Automation's agent ended without closing the request. */
  'not-carried-out': {
    carrier: owner('not-carried-out', { sessionId: SESSION }),
    scenario: 'automationOffDecision',
    automation: {
      standing: { kind: 'waiting', cause: 'decision-not-carried-out', source: 'note' },
    },
  },
  /** The owner starts it, but a Task's agent works now. */
  held: {
    carrier: owner('automation-off'),
    scenario: 'automationDecision',
    automation: OFF,
    hold: taskHeld,
  },
  /** An agent works, and the owner may still decide in place, … */
  'decide-while-working': {
    carrier: automation,
    scenario: 'automationDecision',
    automation: RUNNING,
    hold: taskHeld,
    whileAgentWorks: true,
  },
  /** … or change the decision that no agent can carry out. */
  'change-while-working': {
    carrier: owner('no-step'),
    scenario: 'automationDecision',
    automation: RUNNING,
    hold: taskHeld,
    whileAgentWorks: true,
  },
  /** The result of a step waits for the owner first. */
  'awaiting-confirmation': {
    carrier: owner('awaiting-confirmation', { step: 'breakdown', title: 'Breakdown' }),
    scenario: 'automationOffDecision',
    automation: OFF,
    position: 'awaiting-confirmation',
  },
  /** A person works on the step now. */
  'person-working': {
    carrier: owner('person-working', { step: 'acceptance', title: 'Acceptance' }),
    scenario: 'automationOffDecision',
    automation: OFF,
    position: 'active',
  },
  /** The decision went to two places at once, or its return has no step an agent does. */
  'no-step': {
    carrier: owner('no-step'),
    scenario: 'automationOffDecision',
    automation: OFF,
  },
  'given-back': {
    carrier: automation,
    scenario: 'automationOffDecision',
    automation: { standing: { kind: 'waiting', cause: 'decision-request', source: 'note' } },
  },
  /** Not decided yet: the agent recommends an answer without going back, … */
  'recommends-stay': {
    carrier: automation,
    scenario: 'automationOffDecision',
    automation: { standing: { kind: 'waiting', cause: 'decision-request', source: 'note' } },
  },
  'recommends-long': {
    carrier: automation,
    scenario: 'automationOffDecision',
    automation: { standing: { kind: 'waiting', cause: 'decision-request', source: 'note' } },
  },
  /** … or with a return to a step, … */
  'recommends-step': {
    carrier: automation,
    scenario: 'automationOffDecision',
    automation: { standing: { kind: 'waiting', cause: 'decision-request', source: 'note' } },
  },
  /** … or says that it recommends nothing. */
  'recommends-nothing': {
    carrier: automation,
    scenario: 'automationOffDecision',
    automation: { standing: { kind: 'waiting', cause: 'decision-request', source: 'note' } },
  },
} as const satisfies Record<
  string,
  {
    readonly carrier: DecisionCarrier;
    readonly scenario: Scenario;
    readonly automation: AutomationFixture;
    readonly hold?: WorkflowActionProjection['checkoutHold'];
    readonly position?: Parameters<typeof atStep>[0];
    readonly whileAgentWorks?: boolean;
    /** The workspace was read before the decision. */
    readonly behind?: boolean;
  }
>;

export type CarriedState = keyof typeof states;
export const carriedStates = Object.keys(states) as readonly CarriedState[];
const undecided: readonly CarriedState[] = [
  'decide-while-working',
  'given-back',
  'recommends-stay',
  'recommends-long',
  'recommends-step',
  'recommends-nothing',
];

function noteOf(state: CarriedState, locale: Locale): AgentNoteEntry {
  const text = TEXT[locale];
  const base = undecided.includes(state) ? awaitingDecisionNote : decidedDecisionNote;
  const { recommendedReturn: _step, ...asked } = base.state.decision!.escalation!;
  const [escalate, decide] = decidedDecisionNote.events;
  const { current } = base.state.decision!;
  const question = {
    ...escalate!,
    change: { kind: 'escalate' as const, reason: text.reason, recommendation: 'none' as const },
  };
  const decided = {
    ...decide!,
    change: {
      kind: 'decide' as const,
      instruction: text.instruction,
      route: { kind: 'in-place' as const },
    },
  };
  const entry: AgentNoteEntry = {
    ...base,
    note: { ...base.note, title: text.question, body: text.body, refs: [] },
    state: {
      ...base.state,
      decision: {
        ...base.state.decision,
        ...('whileAgentWorks' in states[state] ? { whileAgentWorks: true as const } : {}),
        escalation: { ...asked, reason: text.reason, recommendation: 'none' },
        ...(current ? { current: { ...current, instruction: text.instruction } } : {}),
      },
    },
    events: current ? [question, decided] : [question],
  };

  switch (state) {
    case 'given-back': {
      const back = {
        ...question,
        id: 'd1000000-0000-4000-8000-000000000025',
        previous: decided.id,
        at: '2026-12-11T12:20:00.000Z',
        change: { ...question.change, reason: text.givenBack },
      };

      return {
        ...entry,
        state: {
          ...entry.state,
          revision: back.id,
          changedAt: back.at,
          statusEventId: back.id,
          decision: {
            ...entry.state.decision,
            escalation: {
              eventId: back.id,
              at: back.at,
              reason: text.givenBack,
              givenBack: true,
              recommendation: 'none',
            },
          },
        },
        events: [question, decided, back],
      };
    }

    case 'recommends-stay':
      return recommending(entry, { text: text.stay, reason: text.stayWhy });
    case 'recommends-long':
      return recommending(entry, { text: text.long, reason: text.longWhy });
    case 'recommends-step':
      return recommending(
        entry,
        { text: text.step, reason: text.stepWhy },
        { step: 'solution', title: text.steps[1] },
      );
    default:
      return entry;
  }
}

/** The workspace with the attention item the Runtime derives for this request, if it has one. */
async function workspaceOf(
  scenario: Scenario,
  entry: AgentNoteEntry,
  carrier: DecisionCarrier,
  another?: { readonly noteId: string; readonly title: string },
) {
  const base = await scenarioReads.workspace(scenario);
  const tasks = base.sections.tasks;
  if (tasks.state !== 'available') {
    return base;
  }

  const waits = another !== undefined || entry.state.decision?.phase === 'awaiting-owner';
  const attention = tasks.data.attention.flatMap((item) =>
    item.code !== 'decision-required'
      ? [item]
      : waits || asksOwner(carrier)
        ? [
            {
              ...item,
              title: entry.note.title,
              notes: [
                { noteId: entry.note.id, title: entry.note.title },
                ...(another ? [another] : []),
              ],
              ...(waits
                ? {}
                : {
                    code: 'decision-unexecuted' as const,
                    action: 'carry-out-decision' as const,
                  }),
            },
          ]
        : [],
  );

  const { sessions } = base.sections;
  // The Runtime lists the question of a Session too: the row of the decision has it already.
  const question =
    carrier.kind === 'session' && carrier.state === 'asks'
      ? [
          {
            id: `session-attention.${carrier.sessionId}`,
            kind: 'session' as const,
            title: entry.note.title,
            reason: 'The session waits for your input.',
            targetId: carrier.sessionId,
            priority: 'high' as const,
            code: 'session-input',
            actor: 'owner' as const,
            action: 'answer-session' as const,
          },
        ]
      : [];

  return {
    ...base,
    sections: {
      ...base.sections,
      tasks: { ...tasks, data: { ...tasks.data, attention } },
      ...(sessions.state === 'available'
        ? {
            sessions: {
              ...sessions,
              data: { ...sessions.data, attention: [...sessions.data.attention, ...question] },
            },
          }
        : {}),
    },
  };
}

function sourceOf(state: CarriedState, locale: Locale): Partial<ControlCenterSource> {
  const { carrier, scenario, ...rest } = states[state];
  const entry = carriedBy(noteOf(state, locale), carrier);
  const returns = (['requirements', 'solution', 'breakdown'] as const).map((step, index) => ({
    step,
    title: TEXT[locale].steps[index]!,
  }));

  return {
    notes: createFixtureAgentNotesApi([entry, openNote], { carrier }),
    workspace: () =>
      workspaceOf(
        scenario,
        entry,
        carrier,
        'behind' in rest ? { noteId: 'another', title: TEXT[locale].another } : undefined,
      ),
    projection: () => ({
      ...scenarioReads.projection(scenario),
      decisions: decisionFactsOf(returns, carrier, [entry]),
      ...('hold' in rest ? { checkoutHold: rest.hold } : {}),
      ...('position' in rest ? atStep(rest.position) : {}),
    }),
  };
}

// One Runtime for each story: a new one on every render would read again without end.
const sources = new Map<string, Partial<ControlCenterSource>>();
const sourceFor = (state: CarriedState, locale: Locale) => {
  const key = `${state}:${locale}`;
  const source = sources.get(key) ?? sourceOf(state, locale);
  sources.set(key, source);

  return source;
};

export interface DecisionCarriedProps {
  readonly state: CarriedState;
  readonly screen?: 'overview' | 'note';
  readonly locale?: Locale;
}

export function DecisionCarried({
  state,
  screen = 'overview',
  locale = 'en',
}: DecisionCarriedProps) {
  const { scenario, automation: standing } = states[state];
  const source = sourceFor(state, locale);

  return screen === 'overview' ? (
    <AutomationScreen scenario={scenario} automation={standing} locale={locale} extend={source} />
  ) : (
    <SpecificationNowScreen
      scenario={scenario}
      locale={locale}
      path={`/specs/sso/notes/${decidedDecisionNote.note.id}?collection=current`}
      extend={source}
    />
  );
}
