import type {
  AgentNote,
  AgentNoteEntry,
  AgentNoteEvent,
  AgentNoteEventAuthor,
  AgentNoteEventChange,
  CommitInfo,
} from '@nevo/specflow-contracts/documents';
import type { AgentNoteListResponse, ChangeAgentNoteResult } from '@nevo/specflow-contracts/notes';
import { HttpClientError } from '@nevo/http-client';
import type { PostActionResult } from '@nevo/specflow-contracts/workflow';
import { ApiError } from '../../../api';
import type { AgentNotesApi } from '../read-model';

/*
 * Notes of the control center's "Single sign-on" Specification (`sso`, Tasks T-01 to T-07; T-06 is
 * cancelled) in every state the Notes page shows, as the Runtime's list read answers them
 * (`AgentNoteEntry`: the note, its folded state, its events).
 */

const implementer = { archetype: 'implementer', provider: 'claude', model: 'claude-opus-5-5' };

const attempt = (stepTitle: string, attemptNo: number, taskId?: string) => ({
  step: stepTitle.toLowerCase(),
  stepTitle,
  attempt: attemptNo,
  attemptId: `a1b2c3d4-0000-4000-8000-00000000000${attemptNo}`,
  sessionId: `session-${attemptNo}`,
  ...(taskId ? { taskId } : {}),
});

const owner: AgentNoteEventAuthor = {
  kind: 'owner',
  actorId: 'runtime:trusted-local',
  trust: 'local',
};

function note(
  partial: Pick<AgentNote, 'id' | 'kind' | 'title' | 'body' | 'createdAt'> &
    Partial<Pick<AgentNote, 'source' | 'target' | 'refs'>>,
): AgentNote {
  return {
    schemaVersion: 1,
    source: attempt('Implementation', 1, 'T-02'),
    target: {},
    refs: [],
    actor: implementer,
    ...partial,
  };
}

function event(
  id: string,
  noteValue: AgentNote,
  at: string,
  author: AgentNoteEventAuthor,
  change: AgentNoteEventChange,
  previous: string | null = null,
): AgentNoteEvent {
  return {
    schemaVersion: 1,
    id,
    noteId: noteValue.id,
    previous,
    at,
    author,
    ...(author.kind === 'owner' ? {} : { actor: implementer }),
    change,
  };
}

const rateLimit = note({
  id: '0f6b3c1e-8d2a-4f7b-9c1d-2e3f4a5b6c7d',
  kind: 'issue',
  title: 'Session refresh has no rate limit on the token endpoint',
  body: '## What I saw\n\nWhile wiring the session cookie I noticed that `POST /auth/refresh` accepts any number of calls.\n\n- A stolen refresh token can be replayed without limit.\n- This is outside my Task; the rate-limit Task owns it.',
  target: { taskId: 'T-07' },
  refs: [{ path: 'src/auth/refresh.ts', line: 18, endLine: 31 }, { path: 'docs/auth.md' }],
  createdAt: '2026-12-09T08:40:00.000Z',
});

const sharedHelper = note({
  id: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d',
  kind: 'idea',
  title: 'Share one token refresh helper between the web and CLI clients',
  body: 'Both clients repeat the same retry-on-401 logic. One helper in `packages/auth-client` would keep the refresh rules in one place.',
  source: attempt('Implementation', 2, 'T-02'),
  createdAt: '2026-12-09T09:05:00.000Z',
});

const redirect = note({
  id: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f',
  kind: 'issue',
  title: 'The redirect allowlist accepts any subdomain',
  body: 'The return URL check matches `*.example.com`, so a takeover of any subdomain becomes an open redirect.',
  source: { kind: 'session', sessionId: 'session-review' },
  target: { taskId: 'T-04' },
  refs: [{ path: 'src/auth/return-url.ts', line: 7 }],
  createdAt: '2026-12-09T10:20:00.000Z',
});

const samlMetadata = note({
  id: '3e4f5a6b-7c8d-4e9f-8a0b-1c2d3e4f5a6b',
  kind: 'issue',
  title: 'SAML metadata is fetched over plain HTTP',
  body: [
    'The legacy tenants configure their IdP metadata URL by hand and two of them use `http://`. The metadata (and its signing certificate) can be swapped in transit.',
    '',
    'The tenants’ configuration export from commit `e41a7c9b2d0f6853a1c7e9b4d2f0a6c8e3b5d719` lists them:',
    '',
    '- `acme-legacy`: `http://idp.acme.example/metadata.xml`;',
    '- `globex-eu`: `http://sso.globex.example/saml/metadata`.',
    '',
    'The SAML fallback should refuse non-HTTPS metadata URLs and say which tenant has to change its configuration.',
  ].join('\n'),
  source: { ...attempt('Breakdown', 1), sessionId: 'session-review-breakdown' },
  refs: [
    { path: 'config/tenants/legacy.yaml', line: 12, endLine: 19 },
    { path: 'src/auth/saml/metadata.ts', line: 31 },
  ],
  createdAt: '2026-12-08T16:00:00.000Z',
});

const auditLog = note({
  id: '5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d',
  kind: 'issue',
  title: 'Audit log stores raw e-mail addresses',
  body: 'Sign-in events keep the full e-mail address. The retention policy the security team is preparing will likely ask for a pseudonymous user id instead.',
  source: attempt('Implementation', 1, 'T-02'),
  target: { taskId: 'T-05' },
  createdAt: '2026-12-09T15:30:00.000Z',
});

const providerName = note({
  id: '6b7c8d9e-0f1a-4b2c-8d3e-4f5a6b7c8d9e',
  kind: 'idea',
  title: 'Show the identity provider’s name on the sign-in button',
  body: 'Users of tenants with several providers cannot tell which button is theirs. The button could read “Sign in with <provider>”.',
  source: attempt('Specification review', 1),
  createdAt: '2026-12-08T15:10:00.000Z',
});

const expiredCodes = note({
  id: '8d9e0f1a-2b3c-4d4e-8f5a-6b7c8d9e0f1a',
  kind: 'issue',
  title: 'Token exchange accepts expired authorization codes',
  body: 'The exchange checks the code’s signature but not its `exp`. A code captured from a log could be exchanged hours later.',
  source: attempt('Review', 1, 'T-02'),
  target: { taskId: 'T-02' },
  refs: [{ path: 'src/auth/exchange.ts', line: 42 }],
  createdAt: '2026-12-09T08:10:00.000Z',
});

const localStorageTokens = note({
  id: '9e0f1a2b-3c4d-4e5f-8a6b-7c8d9e0f1a2b',
  kind: 'idea',
  title: 'Keep tokens in localStorage instead of cookies',
  body: 'It would make the CLI login flow and the web flow share the same storage code.',
  source: attempt('Implementation', 2, 'T-02'),
  createdAt: '2026-12-09T09:30:00.000Z',
});

const breakdown = { kind: 'attempt' as const, ...attempt('Breakdown', 1) };

const breakdownResolve = event(
  'e1000000-0000-4000-8000-000000000001',
  samlMetadata,
  '2026-12-09T11:00:00.000Z',
  breakdown,
  {
    kind: 'resolve',
    resolution: 'task-created',
    taskId: 'T-06',
    taskTitle: 'SAML fallback for legacy tenants',
    reason:
      'T-06 “SAML fallback for legacy tenants” refuses metadata URLs that are not HTTPS (acceptance criterion 3).',
  },
);

const providerResolve = event(
  'e1000000-0000-4000-8000-000000000002',
  providerName,
  '2026-12-09T11:05:00.000Z',
  breakdown,
  {
    kind: 'resolve',
    resolution: 'task-created',
    taskId: 'T-03',
    taskTitle: 'Sign-in button and provider redirect',
    reason:
      'Created T-03 “Sign-in button and provider redirect”; its acceptance criteria name the provider on the button.',
  },
);

const expiredResolve = event(
  'e1000000-0000-4000-8000-000000000003',
  expiredCodes,
  '2026-12-09T14:20:00.000Z',
  { kind: 'attempt', ...attempt('Implementation', 2, 'T-02') },
  {
    kind: 'resolve',
    resolution: 'implemented',
    reason: 'The exchange now refuses codes past `exp` and a test covers an expired code.',
    refs: [
      { path: 'src/auth/exchange.ts', line: 40, endLine: 48 },
      { path: 'src/auth/exchange.test.ts' },
    ],
  },
);

const ownerReject = event(
  'e1000000-0000-4000-8000-000000000004',
  localStorageTokens,
  '2026-12-09T16:40:00.000Z',
  owner,
  {
    kind: 'reject',
    reason:
      'HttpOnly cookies are the decided approach (decision D3): tokens in localStorage are readable by any script on the page.',
  },
);

const auditImplemented = event(
  'e1000000-0000-4000-8000-000000000005',
  auditLog,
  '2026-12-10T09:12:00.000Z',
  { kind: 'attempt', ...attempt('Implementation', 1, 'T-05') },
  {
    kind: 'resolve',
    resolution: 'implemented',
    reason:
      'Audit events store a salted hash of the user id; e-mail addresses are no longer written.',
  },
);

const auditRejected = event(
  'e1000000-0000-4000-8000-000000000006',
  auditLog,
  '2026-12-10T09:15:00.000Z',
  owner,
  {
    kind: 'reject',
    reason: 'Wait for the retention policy; the security team decides what the log keeps.',
  },
);

/** A note never changed since it was recorded: open, about its own target. */
export const openEntryOf = (value: AgentNote): AgentNoteEntry => ({
  note: value,
  state: {
    status: 'open',
    storedStatus: 'open',
    target: value.target,
    revision: value.id,
    changedAt: value.createdAt,
  },
  events: [],
});

/** A note closed by one event (`resolve` → done, `reject` → rejected). */
const closedEntryOf = (value: AgentNote, closing: AgentNoteEvent): AgentNoteEntry => {
  const status = closing.change.kind === 'resolve' ? 'done' : 'rejected';

  return {
    note: value,
    state: {
      status,
      storedStatus: status,
      target: value.target,
      revision: closing.id,
      changedAt: closing.at,
      statusEventId: closing.id,
    },
    events: [closing],
  };
};

export const openNote = openEntryOf(rateLimit);

/** Resolved by a Task created for it, which was cancelled since: open again (derived, P2). */
export const reopenedNote: AgentNoteEntry = {
  ...closedEntryOf(samlMetadata, breakdownResolve),
  state: {
    ...closedEntryOf(samlMetadata, breakdownResolve).state,
    status: 'open',
    reopened: {
      reason: 'task-cancelled',
      taskId: 'T-06',
      taskTitle: 'SAML fallback for legacy tenants',
    },
  },
};

const logoutRedirect = note({
  id: '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a',
  kind: 'issue',
  title: 'Logout does not end the identity provider session',
  body: 'Signing out clears our cookie only. With single sign-on the next sign-in goes straight through, so a shared computer stays signed in.',
  source: attempt('Implementation', 1, 'T-01'),
  target: { taskId: 'T-01' },
  createdAt: '2026-12-09T11:15:00.000Z',
});

/**
 * Open, recorded about a Task that has finished since (T-01 is completed): no agent of that Task
 * will handle it, so it is about the whole Specification now (the stored target stays T-01).
 */
export const fallbackNote: AgentNoteEntry = {
  ...openEntryOf(logoutRedirect),
  state: {
    ...openEntryOf(logoutRedirect).state,
    target: {},
    fallback: {
      reason: 'task-finished',
      taskId: 'T-01',
      taskTitle: 'Evaluate identity provider SDKs',
    },
  },
};

/** Changed in two places (P5): done in one, rejected in the other; open until a change joins them. */
export const conflictNote: AgentNoteEntry = {
  note: auditLog,
  state: {
    status: 'open',
    storedStatus: 'open',
    target: { taskId: 'T-05' },
    revision: auditRejected.id,
    changedAt: auditRejected.at,
    diverged: {
      heads: [
        { eventId: auditImplemented.id, status: 'done', target: { taskId: 'T-05' } },
        { eventId: auditRejected.id, status: 'rejected', target: { taskId: 'T-05' } },
      ],
    },
  },
  events: [auditImplemented, auditRejected],
};

export const taskCreatedNote = closedEntryOf(providerName, providerResolve);
export const implementedNote = closedEntryOf(expiredCodes, expiredResolve);
export const rejectedNote = closedEntryOf(localStorageTokens, ownerReject);

const longBodyNote = note({
  id: '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
  kind: 'issue',
  title:
    'Logout does not revoke the refresh token on the identity provider, so a copied token keeps working after the user signs out everywhere',
  body: [
    '## What I saw',
    '',
    'Signing out clears the session cookie and the local refresh token, but nothing calls the provider’s revocation endpoint. A refresh token copied before sign-out (from a backup, a shared machine or a log line) keeps producing new access tokens until it expires — 30 days with the current provider settings.',
    '',
    '## Why it matters',
    '',
    '- “Sign out everywhere” in the account menu promises the opposite.',
    '- The incident runbook tells support to ask users to sign out after a suspected leak; that step does nothing for the refresh token.',
    '- Two of the three providers we support expose `revocation_endpoint` in their discovery document; the third needs an admin API call.',
    '',
    '## What I did not do',
    '',
    'This is outside my Task (the session cookie). I did not change the logout flow. A Task for logout should call `revocation_endpoint` when the provider has one and record when it cannot, so the account page can say that tokens stay valid until they expire.',
    '',
    '```ts',
    'await client.revoke(refreshToken, { tokenTypeHint: "refresh_token", clientAuthentication: "client_secret_basic" });',
    '```',
  ].join('\n'),
  source: attempt('Implementation', 1, 'T-02'),
  target: { taskId: 'T-03' },
  refs: [
    { path: 'src/auth/logout.ts', line: 12, endLine: 37 },
    { path: 'src/auth/providers/discovery.ts', line: 54 },
    { path: 'docs/runbooks/suspected-token-leak.md' },
  ],
  createdAt: '2026-12-10T07:55:00.000Z',
});

/*
 * Notes shaped like the ones agents write on a real Specification: several paragraphs with inline
 * code, a long commit hash, bullets and two or three places in the repository. Their sources are
 * Sessions of the Specification, so the details can open them.
 */
const outboxBody = [
  'While wiring the session store into the token exchange I noticed that `OutboxRelay.flush()` reads the pending rows again after `commit()` returns, without checking their `dispatched_at`.',
  '',
  'On a slow replica the relay can publish the same `SessionIssued` event twice. I reproduced it once on commit `9f3c2a7e41b8d6c05e2f1a9b7d4c3e8f60a1b2c3` with two workers:',
  '',
  '- worker A commits the session and marks its outbox row as dispatched;',
  '- worker B still holds the old snapshot and publishes the same row again;',
  '- consumers that are not idempotent (the audit log, the welcome e-mail) act twice.',
  '',
  'This is outside my Task: the relay belongs to the messaging layer. The fix is probably `SELECT … FOR UPDATE SKIP LOCKED` in `claimPending()`, or a unique `(aggregate_id, sequence)` index on the consumer side.',
  '',
  'I did not change the relay; the session store calls it as before.',
].join('\n');

const outboxRefs = [
  { path: 'src/messaging/outbox/OutboxRelay.ts', line: 88, endLine: 131 },
  { path: 'src/messaging/outbox/claimPending.ts', line: 14 },
  { path: 'docs/architecture/messaging-outbox.md' },
];

const outbox = note({
  id: '4c5d6e7f-8a9b-4c0d-9e1f-2a3b4c5d6e7f',
  kind: 'issue',
  title: 'The outbox relay can publish a committed session event twice',
  body: outboxBody,
  source: { ...attempt('Implementation', 1, 'T-02'), sessionId: 'session-impl' },
  target: { taskId: 'T-05' },
  refs: outboxRefs,
  createdAt: '2026-12-10T08:12:00.000Z',
});

/** Recorded by an Implementation attempt and never changed: no history beyond Recorded. */
export const outboxNote = openEntryOf(outbox);

const cookieScope = note({
  id: '5d6e7f8a-9b0c-4d1e-8f2a-3b4c5d6e7f8a',
  kind: 'issue',
  title: 'The session cookie is scoped to the parent domain',
  body: [
    'The exchange sets the cookie with `Domain=example.com`, so every subdomain receives it, including the marketing site that runs third-party scripts.',
    '',
    'The decision record asks for a host-only cookie on `app.example.com`. Commit `3b8e1f0c9d27a4e6b5c81f2d0a9e7c4b13f6d580` introduced the domain attribute to make the old admin panel work; the panel moved to the app host since.',
    '',
    '- Drop the `Domain` attribute so the cookie stays host-only.',
    '- Keep `SameSite=Lax` and `Secure`; both are already right.',
  ].join('\n'),
  source: { ...attempt('Review', 1, 'T-02'), sessionId: 'session-review' },
  refs: [
    { path: 'src/auth/session-cookie.ts', line: 22, endLine: 35 },
    { path: 'docs/decisions/0007-session-cookie.md' },
  ],
  createdAt: '2026-12-09T13:40:00.000Z',
});

const cookieRetarget = event(
  'e1000000-0000-4000-8000-000000000007',
  cookieScope,
  '2026-12-09T14:05:00.000Z',
  owner,
  {
    kind: 'retarget',
    targetTaskId: 'T-02',
    reason: 'The cookie is set by the token exchange, so its Task owns the fix.',
  },
);

const cookieResolve = event(
  'e1000000-0000-4000-8000-000000000008',
  cookieScope,
  '2026-12-09T16:25:00.000Z',
  { kind: 'attempt', ...attempt('Implementation', 2, 'T-02') },
  {
    kind: 'resolve',
    resolution: 'implemented',
    reason:
      'The cookie no longer sets `Domain`; a test checks that `app.example.com` gets a host-only cookie.',
    refs: [
      { path: 'src/auth/session-cookie.ts', line: 22, endLine: 29 },
      { path: 'src/auth/session-cookie.test.ts' },
    ],
  },
  cookieRetarget.id,
);

/** Moved to its Task by the owner, then fixed by the Task's Implementation: a History. */
export const cookieNote: AgentNoteEntry = {
  note: cookieScope,
  state: {
    status: 'done',
    storedStatus: 'done',
    target: { taskId: 'T-02' },
    revision: cookieResolve.id,
    changedAt: cookieResolve.at,
    statusEventId: cookieResolve.id,
  },
  events: [cookieRetarget, cookieResolve],
};

const retryHeader = note({
  id: '6e7f8a9b-0c1d-4e2f-8a3b-4c5d6e7f8a9b',
  kind: 'idea',
  title: 'Honour the identity provider’s Retry-After header on token refresh',
  body: [
    'While we reviewed the security scenarios, the provider’s sandbox answered `429 Too Many Requests` with `Retry-After: 30`. Our client retries after a fixed 2 s and gives up after three tries, so a busy minute signs people out.',
    '',
    'The rate-limit Task could read `Retry-After` and wait for it (capped, so a wrong header cannot freeze the page):',
    '',
    '- up to 60 s for a background refresh;',
    '- never for a sign-in the user is waiting on: show the error instead.',
    '',
    'Trace id of the sandbox run: `b7e2c4a9f1d3058e6a2c9b4f7d1e3a5c`.',
  ].join('\n'),
  source: { kind: 'session', sessionId: 'session-review' },
  target: { taskId: 'T-07' },
  refs: [
    { path: 'src/auth/refresh.ts', line: 40, endLine: 66 },
    { path: 'src/http/retry.ts', line: 9 },
  ],
  createdAt: '2026-12-10T09:48:00.000Z',
});

/** Recorded in an ad-hoc conversation (a Session source), about a Task. */
export const retryHeaderNote = openEntryOf(retryHeader);

/** The realistic notes, with the open-again one, for the details' before/after comparison. */
export const realisticNoteEntries: readonly AgentNoteEntry[] = [
  outboxNote,
  retryHeaderNote,
  reopenedNote,
  cookieNote,
];

/** A long title and body with a code block (the page must wrap them, also at 320 px). */
export const longNote = openEntryOf(longBodyNote);

/** Every state: 5 open (one open again, one in conflict), 2 done, 1 rejected. */
export const allNoteEntries: readonly AgentNoteEntry[] = [
  openNote,
  openEntryOf(sharedHelper),
  openEntryOf(redirect),
  reopenedNote,
  conflictNote,
  taskCreatedNote,
  implementedNote,
  rejectedNote,
];

/** The Overview with one open note and closed ones: the open one first, then the latest closed. */
export const mixedNoteEntries: readonly AgentNoteEntry[] = [
  openNote,
  taskCreatedNote,
  implementedNote,
  rejectedNote,
];

/** No open note: the three most recently closed. */
export const closedNoteEntries: readonly AgentNoteEntry[] = [
  taskCreatedNote,
  implementedNote,
  rejectedNote,
];

/** The list read of these entries: all of them, with their counts by effective status. */
/** `count` copies of `entry`, each its own note (ids and titles numbered). */
function copiesOf(entry: AgentNoteEntry, count: number, from: number): AgentNoteEntry[] {
  return Array.from({ length: count }, (_, index) => {
    const id = `${entry.note.id.slice(0, 24)}${(from + index).toString(16).padStart(12, '0')}`;

    return {
      ...entry,
      note: { ...entry.note, id, title: `${entry.note.title} (${String(from + index)})` },
      events: entry.events.map((event) => ({ ...event, noteId: id })),
    };
  });
}

/** Two- and three-digit counts: 12 open, 105 done, 11 rejected (128 in all). */
export const manyNoteEntries: readonly AgentNoteEntry[] = [
  ...copiesOf(openNote, 12, 1),
  ...copiesOf(implementedNote, 105, 100),
  ...copiesOf(rejectedNote, 11, 300),
];

export function agentNoteListOf(entries: readonly AgentNoteEntry[]): AgentNoteListResponse {
  const count = (status: string) => entries.filter((entry) => entry.state.status === status).length;

  return {
    notes: [...entries],
    total: entries.length,
    counts: { open: count('open'), done: count('done'), rejected: count('rejected') },
  };
}

/**
 * A Runtime's notes in memory for stories: the list read, and the owner's changes applied the way the
 * Runtime folds them for the simple cases a story exercises (a resolve or reject of an open note, a
 * reopen, a retarget). `failList`: every list read fails (the load-error state).
 */
export interface FixtureAgentNotesOptions {
  /** Every list read fails. */
  readonly failList?: boolean;
  /** Every change is refused with this Runtime code (409). */
  readonly refuseChange?: string;
  /** What the owner's commit after a change reports (`postActions`). */
  readonly postActions?: readonly PostActionResult[];
  /** The commit state of a change's document operation (`commit`). */
  readonly commit?: CommitInfo;
}

export function createFixtureAgentNotesApi(
  initial: readonly AgentNoteEntry[],
  { failList = false, refuseChange, postActions, commit }: FixtureAgentNotesOptions = {},
): AgentNotesApi {
  let entries = [...initial];

  return {
    list: () =>
      failList
        ? Promise.reject(new Error('The notes could not be read (story).'))
        : Promise.resolve(agentNoteListOf(entries)),
    change: (_specId, noteId, { action, body }) => {
      if (refuseChange) {
        return Promise.reject(
          new ApiError({
            kind: 'conflict',
            operation: `notes.${action}`,
            outcome: 'not-applied',
            retryable: false,
            status: 409,
            code: refuseChange,
            cause: new HttpClientError(refuseChange, { kind: 'http', status: 409 }),
          }),
        );
      }

      const at = new Date().toISOString();
      const { requestId, ...fields } = body;
      const index = entries.findIndex((entry) => entry.note.id === noteId);
      const current = entries[index]!;
      const change = { kind: action, ...fields } as AgentNoteEventChange;
      const stored: AgentNoteEvent = {
        schemaVersion: 1,
        id: requestId,
        noteId,
        previous: current.state.revision === noteId ? null : current.state.revision,
        at,
        author: owner,
        change,
      };
      const status =
        action === 'resolve'
          ? 'done'
          : action === 'reject'
            ? 'rejected'
            : action === 'reopen'
              ? 'open'
              : current.state.storedStatus;
      const target =
        action === 'retarget'
          ? body.targetTaskId
            ? { taskId: body.targetTaskId }
            : {}
          : current.state.target;
      const { reopened: _reopened, diverged: _diverged, ...kept } = current.state;
      const next: AgentNoteEntry = {
        ...current,
        state: {
          ...kept,
          status,
          storedStatus: status,
          target,
          revision: stored.id,
          changedAt: at,
          ...(action === 'retarget' ? {} : { statusEventId: stored.id }),
        },
        events: [...current.events, stored],
      };
      entries = entries.map((entry, at_) => (at_ === index ? next : entry));
      const result: ChangeAgentNoteResult = {
        noteId,
        eventId: stored.id,
        kind: 'recorded',
        state: next.state,
        ...(commit ? { commit } : {}),
        ...(postActions ? { postActions: [...postActions] } : {}),
      };

      return Promise.resolve(result);
    },
  };
}
