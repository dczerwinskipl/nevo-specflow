import type { AgentNote } from '@nevo/specflow-contracts/documents';
import type { AgentNoteEntry, AgentNoteEvent } from './noteEntries';

/*
 * MOCK (#350 S2): notes of the control center's "Single sign-on" Specification (`sso`, Tasks T-01
 * to T-07; T-06 is cancelled) in every state the Notes page shows.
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
  body: 'The legacy tenants configure their IdP metadata URL by hand and two of them use `http://`. The metadata (and its signing certificate) can be swapped in transit.\n\nThe SAML fallback should refuse non-HTTPS metadata URLs.',
  source: attempt('Breakdown', 1),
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

const breakdownResolve: AgentNoteEvent = {
  id: 'e1000000-0000-4000-8000-000000000001',
  at: '2026-12-09T11:00:00.000Z',
  author: { kind: 'attempt', step: 'breakdown', stepTitle: 'Breakdown', attempt: 1 },
  change: {
    kind: 'resolve',
    resolution: 'task-created',
    taskId: 'T-06',
    reason:
      'T-06 “SAML fallback for legacy tenants” refuses metadata URLs that are not HTTPS (acceptance criterion 3).',
  },
  commit: '2c7e91a',
};

const providerResolve: AgentNoteEvent = {
  id: 'e1000000-0000-4000-8000-000000000002',
  at: '2026-12-09T11:05:00.000Z',
  author: { kind: 'attempt', step: 'breakdown', stepTitle: 'Breakdown', attempt: 1 },
  change: {
    kind: 'resolve',
    resolution: 'task-created',
    taskId: 'T-03',
    reason:
      'Created T-03 “Sign-in button and provider redirect”; its acceptance criteria name the provider on the button.',
  },
  commit: '2c7e91a',
};

const expiredResolve: AgentNoteEvent = {
  id: 'e1000000-0000-4000-8000-000000000003',
  at: '2026-12-09T14:20:00.000Z',
  author: {
    kind: 'attempt',
    step: 'implementation',
    stepTitle: 'Implementation',
    attempt: 2,
    taskId: 'T-02',
  },
  change: {
    kind: 'resolve',
    resolution: 'implemented',
    reason: 'The exchange now refuses codes past `exp` and a test covers an expired code.',
    refs: [
      { path: 'src/auth/exchange.ts', line: 40, endLine: 48 },
      { path: 'src/auth/exchange.test.ts' },
    ],
  },
  commit: 'a81d3b7',
};

const ownerReject: AgentNoteEvent = {
  id: 'e1000000-0000-4000-8000-000000000004',
  at: '2026-12-09T16:40:00.000Z',
  author: { kind: 'owner', name: 'Dominik' },
  change: {
    kind: 'reject',
    reason:
      'HttpOnly cookies are the decided approach (decision D3): tokens in localStorage are readable by any script on the page.',
  },
};

const auditImplemented: AgentNoteEvent = {
  id: 'e1000000-0000-4000-8000-000000000005',
  at: '2026-12-10T09:12:00.000Z',
  author: {
    kind: 'attempt',
    step: 'implementation',
    stepTitle: 'Implementation',
    attempt: 1,
    taskId: 'T-05',
  },
  change: {
    kind: 'resolve',
    resolution: 'implemented',
    reason:
      'Audit events store a salted hash of the user id; e-mail addresses are no longer written.',
  },
};

const auditRejected: AgentNoteEvent = {
  id: 'e1000000-0000-4000-8000-000000000006',
  at: '2026-12-10T09:15:00.000Z',
  author: { kind: 'owner', name: 'Dominik' },
  change: {
    kind: 'reject',
    reason: 'Wait for the retention policy; the security team decides what the log keeps.',
  },
};

const open = (value: AgentNote): AgentNoteEntry => ({
  note: value,
  state: { status: 'open', target: value.target, changedAt: value.createdAt },
  events: [],
});

export const openNote = open(rateLimit);

export const reopenedNote: AgentNoteEntry = {
  note: samlMetadata,
  state: {
    status: 'open',
    target: {},
    closedBy: breakdownResolve,
    changedAt: breakdownResolve.at,
    reopenedBy: { at: '2026-12-10T08:30:00.000Z', taskId: 'T-06', reason: 'task-cancelled' },
  },
  events: [breakdownResolve],
};

export const conflictNote: AgentNoteEntry = {
  note: auditLog,
  state: {
    status: 'open',
    target: { taskId: 'T-05' },
    changedAt: auditRejected.at,
    diverged: [auditImplemented, auditRejected],
  },
  events: [auditImplemented, auditRejected],
};

export const taskCreatedNote: AgentNoteEntry = {
  note: providerName,
  state: { status: 'done', target: {}, closedBy: providerResolve, changedAt: providerResolve.at },
  events: [providerResolve],
};

export const implementedNote: AgentNoteEntry = {
  note: expiredCodes,
  state: {
    status: 'done',
    target: { taskId: 'T-02' },
    closedBy: expiredResolve,
    changedAt: expiredResolve.at,
  },
  events: [expiredResolve],
};

export const rejectedNote: AgentNoteEntry = {
  note: localStorageTokens,
  state: { status: 'rejected', target: {}, closedBy: ownerReject, changedAt: ownerReject.at },
  events: [ownerReject],
};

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
    'await client.revoke(refreshToken, { tokenTypeHint: "refresh_token" });',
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

/** A long title and body (the page must wrap them, also at 375 px). */
export const longNote = open(longBodyNote);

/** Every state: 5 open (one open again, one in conflict), 2 done, 1 rejected. */
export const allNoteEntries: readonly AgentNoteEntry[] = [
  openNote,
  open(sharedHelper),
  open(redirect),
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
