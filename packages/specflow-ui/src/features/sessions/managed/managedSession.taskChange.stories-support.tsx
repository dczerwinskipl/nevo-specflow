import { useState } from 'react';
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router';
import type {
  AgentTaskChange,
  ConversationEntry,
  RequestOrigin,
  SessionSnapshot,
} from '@nevo/specflow-contracts/sessions';
import { createSpecFlowRouter } from '../../../app/router';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { createSpecFlowAppServices } from '../../../services';
import { ApiError } from '../../../api';
import {
  agentAttemptProjection,
  finishedAttemptProjection,
} from '../../tasks/execution/agent/agentAttempt.stories-support';
import { SPEC, TASK } from '../../tasks/execution/projections.stories-support';
import { ManagedSession } from './ManagedSession';
import { Environment } from './managedSession.storyHelpers.stories-support';
import { fixtureSessionId } from './managedSession.stories-support';
import {
  attemptStoppedSnapshot,
  attemptWorkingSnapshot,
  normalRunSnapshot,
  openAttemptId,
  transcriptApi,
} from './managedSession.transcript.stories-support';

/* The Session of an agent that asks to change the text of its own Task. Only the Runtime is a fake. */

const TEXT = {
  en: {
    title: 'Invitation page',
    reason:
      'The approved design says 410 for an expired invitation, the task says 404. I would like the task to say the same as the design.',
    before: [
      '# Invitation page',
      '',
      'The page opens from the link in the e-mail.',
      '',
      '## Acceptance criteria',
      '',
      '- A valid invitation shows the name of the organization.',
      '- An expired invitation returns 404.',
      '- A used invitation returns 404.',
      '',
      '## Verification',
      '',
      'Run the invitation tests.',
      '',
    ],
    from: '- An expired invitation returns 404.',
    to: [
      '- An expired invitation returns 410 and says that it expired.',
      '- The page offers to ask for a new invitation.',
    ],
    message: 'The owner answered your change of the task.',
    brief: 'Build the page a person opens from an invitation.',
    start: 'I will read the task and the approved design first.',
    ask: 'The task and the design give two codes for an expired invitation. I ask to change the task.',
  },
  pl: {
    title: 'Strona zaproszenia',
    reason:
      'Zatwierdzony projekt podaje kod 410 dla wygasłego zaproszenia, a zadanie 404. Chcę, żeby zadanie mówiło to samo co projekt.',
    before: [
      '# Strona zaproszenia',
      '',
      'Strona otwiera się z linku w wiadomości.',
      '',
      '## Kryteria odbioru',
      '',
      '- Ważne zaproszenie pokazuje nazwę organizacji.',
      '- Wygasłe zaproszenie zwraca 404.',
      '- Użyte zaproszenie zwraca 404.',
      '',
      '## Sprawdzenie',
      '',
      'Uruchom testy zaproszeń.',
      '',
    ],
    from: '- Wygasłe zaproszenie zwraca 404.',
    to: [
      '- Wygasłe zaproszenie zwraca 410 i mówi, że wygasło.',
      '- Strona pozwala poprosić o nowe zaproszenie.',
    ],
    message: 'Właściciel odpowiedział na zmianę zadania.',
    brief: 'Zbuduj stronę, którą otwiera osoba z zaproszeniem.',
    start: 'Najpierw przeczytam zadanie i zatwierdzony projekt.',
    ask: 'Zadanie i projekt podają różne kody dla wygasłego zaproszenia. Proszę o zmianę zadania.',
  },
} as const;
type Locale = keyof typeof TEXT;

export const taskChangeStates = [
  'open',
  'loading',
  'working',
  'viewer',
  'unread',
  'failed',
  'allowed',
  'denied',
  'outdated',
  'later-attempt',
  'on-continue',
  'closed',
] as const;
export type TaskChangeState = (typeof taskChangeStates)[number];

const PROPOSAL = '6b1f0a52-1c3d-4e5f-8a9b-0c1d2e3f4a5b';
const MESSAGE = '6b1f0a52-1c3d-4e5f-8a9b-0c1d2e3f4a5c';
const NOTE = '6b1f0a52-1c3d-4e5f-8a9b-0c1d2e3f4a5d';
const AT = '2026-12-15T11:40:00.000Z';

function changeOf(state: AgentTaskChange['state'], locale: Locale): AgentTaskChange {
  const answered = state === 'allowed' || state === 'denied' || state === 'outdated';

  return {
    proposalId: PROPOSAL,
    taskId: TASK,
    reason: TEXT[locale].reason,
    proposedAt: AT,
    state,
    ...(state === 'open' ? {} : { closedAt: AT }),
    ...(answered ? { messageId: MESSAGE } : {}),
    ...(state === 'closed' ? { noteId: NOTE } : {}),
  };
}

const briefOrigin: RequestOrigin = {
  kind: 'specflow-step-brief',
  specId: SPEC,
  step: { id: 'implement', title: 'Implementation' },
  attempt: 2,
};

/** The conversation up to the question: the brief, what the agent read, and that it asks. */
function conversationOf(served: SessionSnapshot, locale: Locale): ConversationEntry[] {
  const text = TEXT[locale];
  const [brief, start, ...rest] = served.entries;
  const said = (entry: ConversationEntry, value: string): ConversationEntry => ({
    ...entry,
    text: { text: value, complete: true },
  });
  const work = rest.filter((entry) => entry.kind === 'work-summary').slice(0, 3);
  const last = work.at(-1)!;

  return [
    {
      ...said(brief!, text.brief),
      origin: briefOrigin,
    },
    said(start!, text.start),
    ...work,
    {
      ...said(start!, text.ask),
      id: '6b1f0a52-1c3d-4e5f-8a9b-0c1d2e3f4a60',
      ordinal: last.ordinal + 1,
    },
  ];
}

type AttemptMessage = NonNullable<SessionSnapshot['session']['agentAttempt']>['messages'][number];

function snapshotOf(state: TaskChangeState, locale: Locale): SessionSnapshot {
  // The first attempt had its answer, and the Session's second one works now.
  const later = state === 'later-attempt';
  const runs =
    later ||
    state === 'working' ||
    state === 'allowed' ||
    state === 'denied' ||
    state === 'outdated';
  const ended = state === 'closed';
  const served = runs
    ? attemptWorkingSnapshot()
    : ended
      ? normalRunSnapshot()
      : attemptStoppedSnapshot();
  const entries = conversationOf(served, locale);
  const last = entries.at(-1)!;
  const changeState =
    state === 'on-continue' || later
      ? 'allowed'
      : state === 'allowed' || state === 'denied' || state === 'outdated' || state === 'closed'
        ? state
        : 'open';
  const queued: AttemptMessage[] =
    state === 'on-continue'
      ? [{ messageId: MESSAGE, text: TEXT[locale].message, sentAt: AT, state: 'queued' }]
      : [];

  return {
    ...served,
    entries: [
      ...entries,
      ...(later || state === 'allowed' || state === 'denied' || state === 'outdated'
        ? [
            {
              ...last,
              id: MESSAGE,
              ordinal: last.ordinal + 1,
              kind: 'request' as const,
              delivery: 'delivered' as const,
              text: { text: TEXT[locale].message, complete: true as const },
              origin: {
                kind: 'specflow-task-change-answer' as const,
                proposalId: PROPOSAL,
                taskId: TASK,
                answer: later ? ('allowed' as const) : state,
              },
            },
          ]
        : []),
      ...(later
        ? [
            {
              ...entries[0]!,
              id: '6b1f0a52-1c3d-4e5f-8a9b-0c1d2e3f4a62',
              ordinal: last.ordinal + 2,
              origin: { ...briefOrigin, attempt: 3 },
            },
          ]
        : []),
      ...(runs
        ? []
        : [
            {
              ...last,
              id: '6b1f0a52-1c3d-4e5f-8a9b-0c1d2e3f4a61',
              ordinal: last.ordinal + 2,
              kind: 'outcome' as const,
              text: { text: 'completed', complete: true as const },
            },
          ]),
    ],
    session: {
      ...served.session,
      title: TEXT[locale].title,
      // As the Runtime stores it while a Turn runs.
      readiness: runs ? 'busy' : 'ready',
      capabilities: {
        ...served.session.capabilities,
        manage: state !== 'viewer',
        ...(state === 'viewer' ? {} : { taskChange: true }),
      },
      agentStep: {
        stepId: 'implement',
        stepTitle: 'Implementation',
        attempt: 2,
        taskId: TASK,
        taskTitle: TEXT[locale].title,
      },
      agentAttempt: {
        attemptId: openAttemptId,
        open: !ended,
        input: 'live',
        messages: queued,
        // The Session names the changes of its latest attempt only.
        ...(later ? {} : { taskChanges: [changeOf(changeState, locale)] }),
      },
      stepAttempts: [
        {
          attemptId: openAttemptId,
          stepId: 'implement',
          stepTitle: 'Implementation',
          attempt: 2,
          taskId: TASK,
          ...(ended ? { finishedTurnId: last.turnId } : {}),
        },
      ],
    },
  };
}

/** A Runtime that holds one Session, and the change the owner answers in it. */
function runtimeOf(state: TaskChangeState, locale: Locale) {
  let now = state;
  const text = TEXT[locale];
  const before = text.before.join('\n');
  const after = before.replace(text.from, text.to.join('\n'));
  const defaults = createSpecFlowAppServices();
  const base = transcriptApi(snapshotOf(state, locale));
  const projection = () => {
    if (now === 'closed') {
      return finishedAttemptProjection();
    }

    const running =
      now === 'later-attempt' ||
      now === 'working' ||
      now === 'allowed' ||
      now === 'denied' ||
      now === 'outdated';
    const at = agentAttemptProjection(running ? 'working' : 'stopped');
    const open = now === 'open' || now === 'working' || now === 'viewer' || now === 'loading';

    return {
      ...at,
      agentAttempt: {
        ...at.agentAttempt!,
        sessionId: fixtureSessionId,
        ...(open ? { taskChange: changeOf('open', locale) } : {}),
      },
    };
  };

  const services = createSpecFlowAppServices({
    taskAuthoringApi: {
      ...defaults.taskAuthoringApi,
      taskActions: () => Promise.resolve(projection()),
    },
    workflowExecutionApi: {
      ...defaults.workflowExecutionApi,
      history: () =>
        Promise.resolve({
          subject: { kind: 'task', specId: SPEC, taskId: TASK },
          items: [
            {
              kind: 'attempt',
              sequence: 2,
              step: 'implement',
              stepTitle: 'Implementation',
              attempt: 2,
              startedAt: AT,
              endedAt: AT,
              actor: {
                class: 'agent',
                details: {
                  archetype: 'implementer',
                  provider: 'claude',
                  model: 'claude-opus-5-5',
                  sessionId: fixtureSessionId,
                },
              },
              outcome: { kind: 'transition', transition: 'done', artifacts: [] },
              transitionLabel: 'Done',
              transitionTarget: { kind: 'step', step: 'review', stepTitle: 'Review' },
            },
          ],
        }),
      taskChange: () =>
        state === 'loading'
          ? new Promise(() => undefined)
          : state === 'unread'
            ? Promise.reject(
                new ApiError({
                  kind: 'unavailable',
                  operation: 'workflow.taskChange',
                  outcome: 'not-applied',
                  retryable: true,
                }),
              )
            : Promise.resolve({ change: changeOf('open', locale), before, after }),
      answerTaskChange: (_subject, { answer }) => {
        if (state === 'failed') {
          return Promise.reject(
            new ApiError({
              kind: 'conflict',
              operation: 'workflow.answerTaskChange',
              outcome: 'not-applied',
              retryable: false,
              code: 'WORKFLOW_STATE_CONFLICT',
            }),
          );
        }

        // Nothing streams here, so an allowed change waits for the agent to be resumed.
        now = answer === 'allow' ? 'on-continue' : 'denied';

        return Promise.resolve({
          change: changeOf(answer === 'allow' ? 'allowed' : 'denied', locale),
          delivery: answer === 'allow' ? 'on-continue' : 'continued',
        });
      },
    },
  });

  return {
    api: {
      ...base,
      snapshot: () => transcriptApi(snapshotOf(now, locale)).snapshot(fixtureSessionId),
    },
    router: createSpecFlowRouter(
      createMemoryHistory({ initialEntries: [`/sessions/${fixtureSessionId}`] }),
      services,
    ),
  };
}

export function TaskChangeSession({
  state,
  locale = 'en',
  run = '',
}: {
  readonly state: TaskChangeState;
  readonly locale?: Locale;
  /** A story that answers names its own run. */
  readonly run?: string;
}) {
  return <Screen key={`${state}:${locale}:${run}`} state={state} locale={locale} />;
}

function Screen({ state, locale }: { readonly state: TaskChangeState; readonly locale: Locale }) {
  const [{ api, router }] = useState(() => runtimeOf(state, locale));

  return (
    <Environment locale={locale}>
      <RouterContextProvider router={router}>
        <UiModulesProvider modules={builtInUiModuleRegistry}>
          <ManagedSession
            sessionId={fixtureSessionId}
            owner="task-change-story"
            api={api}
            workflowSpecification={{ specId: SPEC, collection: 'current' }}
          />
        </UiModulesProvider>
      </RouterContextProvider>
    </Environment>
  );
}
