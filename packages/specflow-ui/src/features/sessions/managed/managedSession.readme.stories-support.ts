import type {
  ConversationEntry,
  RequestOrigin,
  SessionSnapshot,
  WorkDigest,
  WorkSummary,
} from '@nevo/specflow-contracts/sessions';
import type { ManagedSessionsApi } from './api';
import type { SessionContextViewModel } from './context/sessionContextTypes';
import { fixtureSessionId } from './managedSession.stories-support';
import { transcriptApi } from './managedSession.transcript.stories-support';

/**
 * Isolated presentation fixtures for the README captures (`ManagedSession.readme.stories`): the
 * single sign-on example of the README as two Sessions the Runtime could serve, never a production
 * source. One is a Specification-level conversation that reads the repository; the other is the
 * second Implementation attempt of "Token exchange endpoint and session cookie" while its agent
 * works, with a message from the owner it has already read.
 */

const ids = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const readTurn = ids(9301);
const attemptTurn = ids(9302);
const at = (seconds: number) => new Date(Date.UTC(2026, 10, 25, 13, 8, seconds)).toISOString();

/** Builds the conversation entries of one Turn in order. */
function turnEntries(turnId: string) {
  const entries: ConversationEntry[] = [];
  const add = (
    kind: ConversationEntry['kind'],
    text: string,
    extra: Partial<ConversationEntry> = {},
  ) => {
    const ordinal = entries.length + 1;
    entries.push({
      id: ids(9400 + ordinal),
      ordinal,
      revision: 1,
      turnId,
      kind,
      text: { text, complete: true },
      createdAt: at(ordinal),
      ...extra,
    });
  };

  const tool = (title: string, digest: WorkDigest) =>
    add('work-summary', title, { workId: ids(9500 + entries.length + 1), digest });

  return { entries, add, tool };
}

const session = (turnId: string, extra: Partial<SessionSnapshot['session']> = {}) => ({
  sessionId: fixtureSessionId,
  projectId: 'project',
  providerId: 'claude',
  modelId: 'claude-opus-5-5',
  mode: 'workspace-write',
  title: 'Return URL after cookie expiry',
  readiness: 'ready' as const,
  capabilities: {
    view: true,
    manage: true,
    start: true,
    cancel: false,
    message: true,
    questions: true,
    permissions: true,
  },
  createdAt: at(0),
  updatedAt: at(0),
  lastTurnId: turnId,
  ...extra,
});

/** The question the owner asks from the Specification, and how Claude reads the code to answer. */
export function repositoryReadSnapshot(): SessionSnapshot {
  const turn = turnEntries(readTurn);
  turn.add(
    'request',
    'Read src/auth/callback.ts and check what happens to the return URL when the session cookie expires.',
  );
  turn.add('commentary', "I'll read the callback handler and the session refresh.");
  turn.tool('Read', { opened: { read: 1 } });
  turn.tool('Read', { opened: { read: 2 } });
  turn.tool('Grep', { opened: { read: 2, search: 1 } });
  turn.add(
    'answer',
    '**The return URL is lost.** `callback.ts` keeps it in the session cookie. When the cookie ' +
      'has expired, `refreshSession()` starts a new sign-in and redirects to `/` once it succeeds.\n\n' +
      'Keep the return URL in the `state` parameter of the sign-in request instead, and add a test ' +
      'that signs in again after the cookie expires.',
  );
  turn.add('outcome', 'completed');

  return {
    session: session(readTurn),
    revision: 1,
    eventSeq: 1,
    history: { hasOlder: false },
    entries: turn.entries,
  } as SessionSnapshot;
}

/** Work history of the read Turn: the commentary and the three tool calls with their subjects. */
const readWork: readonly WorkSummary[] = [
  { kind: 'commentary', title: "I'll read the callback handler and the session refresh." },
  { kind: 'tool', operation: 'read', subject: 'src/auth/callback.ts' },
  { kind: 'tool', operation: 'read', subject: 'src/auth/session/refresh.ts' },
  { kind: 'tool', operation: 'search', subject: 'returnTo' },
].map((item, index) => ({
  workId: item.kind === 'commentary' ? ids(9600) : ids(9500 + index + 2),
  ordinal: index + 1,
  revision: 1,
  state: 'completed',
  createdAt: at(index),
  updatedAt: at(index + 1),
  ...(item.kind === 'commentary'
    ? { kind: 'commentary', title: { text: item.title!, complete: true } }
    : {
        kind: 'tool',
        title: { text: item.operation === 'read' ? 'Read' : 'Grep', complete: true },
        operation: item.operation as WorkSummary['operation'],
        subject: item.subject!,
        actionCount: 1,
      }),
}));

/** The repository-read Session with its Work history. */
export function repositoryReadApi(): ManagedSessionsApi {
  const base = transcriptApi(repositoryReadSnapshot());

  return {
    ...base,
    work: async (sessionId, turnId, before, signal) => ({
      ...(await base.work(sessionId, turnId, before, signal)),
      items: [...readWork],
    }),
  };
}

const brief = [
  '# Brief: Implementation',
  'Subject: Task Token exchange endpoint and session cookie. Attempt 2.',
  '',
  'Feedback from Review:',
  '<untrusted source="review.feedback">',
  'The refresh path drops the original return URL when the cookie expires mid-request. Keep it in the state parameter and add a test for the expiry case.',
  '</untrusted>',
].join('\n');

const origin: RequestOrigin = {
  kind: 'specflow-step-brief',
  specId: 'single-sign-on',
  step: { id: 'implement', title: 'Implementation' },
  attempt: 2,
};

/** What the owner told the agent while it worked. */
export const ownerHint = 'Keep the refresh token rotation as it is; only the return URL moves.';

/** Attempt 2 of Implementation while its agent works, the owner's message already Delivered. */
export function attemptWorkingSnapshot(): SessionSnapshot {
  const turn = turnEntries(attemptTurn);
  turn.add('request', brief, { origin });
  turn.add(
    'commentary',
    "I'll start with the review feedback: the return URL is lost when the session cookie expires.",
  );
  turn.tool('Read', { opened: { read: 1 } });
  turn.tool('Read', { opened: { read: 2 } });
  turn.add(
    'commentary',
    "I'll move the return URL into the sign-in state parameter and add the test.",
  );
  turn.tool('Edit', { opened: { read: 2, edit: 1 } });
  turn.add('request', ownerHint, { id: ids(9490), delivery: 'delivered' });
  turn.add(
    'commentary',
    'Understood: the rotation stays as it is. Only the return URL moves into the state parameter.',
  );
  turn.tool('Edit', { opened: { read: 2, edit: 2 } });

  return {
    session: session(attemptTurn, {
      title: 'Token exchange endpoint and session cookie · Implementation',
      modelId: 'claude-sonnet',
      capabilities: {
        view: true,
        manage: true,
        start: false,
        cancel: true,
        message: true,
        questions: true,
        permissions: true,
      },
      agentStep: { stepId: 'implement', stepTitle: 'Implementation', attempt: 2 },
      agentAttempt: { attemptId: ids(9901), open: true, input: 'live', messages: [] },
    }),
    revision: 1,
    eventSeq: 1,
    history: { hasOlder: false },
    entries: turn.entries,
    activeTurn: { turnId: attemptTurn, state: 'active', revision: 1, startedAt: at(0) },
    currentActivity: { kind: 'tool', turnId: attemptTurn, operation: 'edit', label: 'Edit' },
  } as SessionSnapshot;
}

/** The attempt's Session as Claude Sonnet 5 serves it (the agent the Task page names). */
export function attemptWorkingApi(): ManagedSessionsApi {
  const served = attemptWorkingSnapshot();
  const base = transcriptApi(served);

  return {
    ...base,
    snapshot: () =>
      Promise.resolve({
        ...served,
        session: { ...served.session, providerTitle: 'Claude', modelTitle: 'Sonnet 5' },
      }),
    providers: async (...args: Parameters<ManagedSessionsApi['providers']>) => {
      const { items } = await base.providers(...args);

      return {
        items: items.map((provider) => ({
          ...provider,
          models: [{ modelId: 'claude-sonnet', title: 'Sonnet 5', efforts: ['high'] }],
        })),
      };
    },
  };
}

const specification = { id: 'single-sign-on', key: 'NEVO-3', title: 'Single sign-on' };
// The ids, titles and the attempt's agent as the README's Task pages and Overview show them.
const tokenTask = { id: 't-04', key: 't-04', title: 'Token exchange endpoint and session cookie' };
const returnTask = { id: 't-02', key: 't-02', title: 'Return users to where they were' };
const executor = { providerId: 'claude', providerTitle: 'Claude', modelTitle: 'Opus 5.5' };
const attemptExecutor = { providerId: 'claude', providerTitle: 'Claude', modelTitle: 'Sonnet 5' };

/** The Specification-level conversation: linked to Single sign-on and two of its Tasks. */
export function repositoryReadContext(): SessionContextViewModel {
  return {
    scope: { kind: 'specification' },
    executor: { status: 'ready', value: executor },
    specification: { status: 'ready', value: specification },
    executionScope: { status: 'ready', value: { kind: 'generic' } },
    relatedTasks: { status: 'ready', value: [tokenTask, returnTask] },
    workHistory: { status: 'ready', value: { turnId: readTurn } },
  };
}

/** The Implementation attempt: the Task it works on. */
export function attemptContext(): SessionContextViewModel {
  return {
    scope: { kind: 'task', taskCount: 1 },
    executor: { status: 'ready', value: attemptExecutor },
    specification: { status: 'ready', value: specification },
    executionScope: {
      status: 'ready',
      value: { kind: 'single-task', role: 'Implementer', task: tokenTask },
    },
    workHistory: { status: 'ready', value: { turnId: attemptTurn } },
    runningTurnId: attemptTurn,
  };
}
