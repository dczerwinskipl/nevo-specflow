import {
  DELEGATED_DECISION_INSTRUCTION,
  type AgentNoteDecisionRoute,
} from '@nevo/specflow-contracts/documents';
import type {
  AgentNote,
  AgentNoteEntry,
  AgentNoteEvent,
  AgentNoteEventAuthor,
  AgentNoteEventChange,
  AgentNotePlan,
  AgentNotePlanTaskProgress,
  AgentNoteRecommendation,
  CommitInfo,
  DecisionCarrier,
} from '@nevo/specflow-contracts/documents';
import type {
  AddOwnerAgentNoteResult,
  AgentNoteListResponse,
  ChangeAgentNoteResult,
  ChangeAgentNotesResult,
} from '@nevo/specflow-contracts/notes';
import { HttpClientError } from '@nevo/http-client';
import type { DecisionFacts, PostActionResult } from '@nevo/specflow-contracts/workflow';
import { ApiError } from '../../../api';
import { ownerMoveOf, type AgentNoteChangeRequest, type AgentNotesApi } from '../read-model';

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

/** The Specification's Tasks that still work, as a note planned in them shows them. */
const fixtureTasks: Readonly<
  Record<string, { readonly title: string; readonly progress: AgentNotePlanTaskProgress }>
> = {
  'T-02': { title: 'Token exchange endpoint and session cookie', progress: 'in-progress' },
  'T-03': { title: 'Sign-in button and provider redirect', progress: 'waiting' },
  'T-04': { title: 'Return users to where they were', progress: 'draft' },
  'T-05': { title: 'Audit log of sign-in events', progress: 'on-hold' },
  'T-07': { title: 'Rate-limit session refresh', progress: 'waiting' },
};

/** The plan of a note in these Tasks. */
const planIn = (
  by: AgentNotePlan['by'],
  taskIds: readonly string[],
  handled: readonly string[] = [],
  inWork: readonly string[] = [],
): AgentNotePlan => ({
  by,
  tasks: taskIds.map((taskId) => ({
    taskId,
    taskTitle: fixtureTasks[taskId]!.title,
    progress: fixtureTasks[taskId]!.progress,
    ...(handled.includes(taskId) ? { handled: true as const } : {}),
    ...(inWork.includes(taskId) ? { inWork: true as const } : {}),
  })),
});

/** Recorded about the whole Specification: nobody looked at it yet. */
export const openNote = openEntryOf(rateLimit);

/** Recorded about a Task no agent has started since. */
const aboutTask = (value: AgentNote): AgentNoteEntry => ({
  ...openEntryOf(value),
  state: { ...openEntryOf(value).state, plan: planIn('target', [value.target.taskId!]) },
});

const redirectNote = aboutTask(redirect);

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
export const outboxNote = aboutTask(outbox);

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
export const retryHeaderNote = aboutTask(retryHeader);

/*
 * Decision requests (#328 S2): an agent's escalated note waiting for the owner (with a recommended
 * checkpoint), the same request decided in place, one whose first decision was replaced by a return,
 * and one the owner created ("Needs my decision").
 */
const decisionEvent = (
  id: string,
  noteValue: AgentNote,
  at: string,
  author: AgentNoteEventAuthor,
  change: AgentNoteEventChange,
  previous: string | null = null,
): AgentNoteEvent => ({ ...event(id, noteValue, at, author, change, previous), schemaVersion: 2 });

const scopeChange = note({
  id: 'd1000000-0000-4000-8000-000000000001',
  kind: 'issue',
  title: 'SAML fallback needs a design decision before the breakdown',
  body: 'The approved design keeps SAML for legacy tenants, but two of them can only send unsigned assertions. Either the design accepts unsigned assertions for them (with an allowlist), or SAML is dropped and those tenants move to OIDC first.',
  source: { ...attempt('Implementation', 1, 'T-02'), sessionId: 'session-impl' },
  createdAt: '2026-12-11T09:00:00.000Z',
});

const scopeEscalate = decisionEvent(
  'd1000000-0000-4000-8000-000000000011',
  scopeChange,
  '2026-12-11T09:00:00.000Z',
  { kind: 'attempt', ...attempt('Implementation', 1, 'T-02'), sessionId: 'session-impl' },
  {
    kind: 'escalate',
    reason: 'Keep SAML with unsigned assertions for two tenants, or drop SAML for them?',
    recommendedReturn: 'solution',
    stepTitle: 'Solution',
  },
);

const escalation = {
  eventId: scopeEscalate.id,
  at: scopeEscalate.at,
  reason: 'Keep SAML with unsigned assertions for two tenants, or drop SAML for them?',
  recommendedReturn: { step: 'solution', title: 'Solution' },
};

/** An agent asked for the owner's decision, recommending a return to Design. */
export const awaitingDecisionNote: AgentNoteEntry = {
  note: scopeChange,
  state: {
    status: 'open',
    storedStatus: 'open',
    target: {},
    revision: scopeEscalate.id,
    changedAt: scopeEscalate.at,
    decision: { phase: 'awaiting-owner', escalation, raisedWith: scopeEscalate.id },
  },
  events: [scopeEscalate],
};

const scopeDecideFirst = decisionEvent(
  'd1000000-0000-4000-8000-000000000012',
  scopeChange,
  '2026-12-11T10:00:00.000Z',
  owner,
  {
    kind: 'decide',
    instruction: 'Keep SAML for both tenants with an allowlist of their issuers.',
    route: { kind: 'in-place' },
  },
  scopeEscalate.id,
);

/** Decided in place: an agent of the next Specification step carries it out. */
export const decidedDecisionNote: AgentNoteEntry = {
  note: scopeChange,
  state: {
    status: 'open',
    storedStatus: 'open',
    target: {},
    revision: scopeDecideFirst.id,
    changedAt: scopeDecideFirst.at,
    decision: {
      phase: 'awaiting-execution',
      escalation,
      raisedWith: scopeEscalate.id,
      current: {
        eventId: scopeDecideFirst.id,
        at: scopeDecideFirst.at,
        instruction: 'Keep SAML for both tenants with an allowlist of their issuers.',
        route: { kind: 'in-place' },
      },
    },
  },
  events: [scopeEscalate, scopeDecideFirst],
};

/** The decision part of a projection: the steps a decision may return to, and who carries it out. */
export const decisionFactsOf = (
  returns: DecisionFacts['returns'],
  carrier: DecisionCarrier,
  decided: readonly AgentNoteEntry[] = [],
): DecisionFacts => ({
  returns,
  carrier,
  requests: decided.flatMap(({ note: { id, title }, state: { decision } }) =>
    decision?.phase === 'awaiting-execution' && decision.current
      ? [
          {
            noteId: id,
            title,
            decisionId: decision.current.eventId,
            carrier: decision.carrier ?? carrier,
          },
        ]
      : [],
  ),
});

/** An entry whose decision this one carries out (or would, while it still waits for the owner). */
export function carriedBy(entry: AgentNoteEntry, carrier: DecisionCarrier): AgentNoteEntry {
  const { attention: _before, ...state } = entry.state;

  return withAttention({
    ...entry,
    state: { ...state, decision: { ...state.decision, carrier } },
  });
}

/** The request with what its agent recommends; without a step, it recommends not to go back. */
export function recommending(
  entry: AgentNoteEntry,
  recommendation: AgentNoteRecommendation,
  recommendedReturn?: { readonly step: string; readonly title: string },
): AgentNoteEntry {
  const { recommendedReturn: _step, ...asked } = entry.state.decision!.escalation!;

  return {
    ...entry,
    state: {
      ...entry.state,
      decision: {
        ...entry.state.decision,
        escalation: {
          ...asked,
          recommendation,
          ...(recommendedReturn ? { recommendedReturn } : {}),
        },
      },
    },
  };
}

const scopeGiveBack = decisionEvent(
  'd1000000-0000-4000-8000-000000000015',
  scopeChange,
  '2026-12-11T12:20:00.000Z',
  { kind: 'attempt', ...attempt('Solution', 2) },
  {
    kind: 'escalate',
    reason:
      'An allowlist of issuers does not help: one tenant shares its issuer with a public test environment. Accept that risk for the tenant, or drop SAML for it?',
  },
  scopeDecideFirst.id,
);

/** Decided in place, and given back by the Solution agent: it waits for the owner again. */
export const givenBackDecisionNote: AgentNoteEntry = {
  note: scopeChange,
  state: {
    status: 'open',
    storedStatus: 'open',
    target: {},
    revision: scopeGiveBack.id,
    changedAt: scopeGiveBack.at,
    statusEventId: scopeGiveBack.id,
    decision: {
      phase: 'awaiting-owner',
      escalation: {
        eventId: scopeGiveBack.id,
        at: scopeGiveBack.at,
        reason: scopeGiveBack.change.kind === 'escalate' ? scopeGiveBack.change.reason : '',
        givenBack: true,
      },
      raisedWith: scopeEscalate.id,
    },
  },
  events: [scopeEscalate, scopeDecideFirst, scopeGiveBack],
};

const scopeToTask = decisionEvent(
  'd1000000-0000-4000-8000-000000000016',
  scopeChange,
  '2026-12-11T10:30:00.000Z',
  owner,
  {
    kind: 'resolve',
    resolution: 'task-updated',
    taskId: 'T-05',
    taskTitle: 'Audit log of sign-in events',
    reason: 'The audit log Task settles how the two tenants are recorded.',
  },
  scopeEscalate.id,
);

/** Given to a Task that was cancelled before it settled the request: it waits for the owner again. */
export const reopenedDecisionNote: AgentNoteEntry = {
  ...awaitingDecisionNote,
  state: {
    ...awaitingDecisionNote.state,
    storedStatus: 'done',
    revision: scopeToTask.id,
    changedAt: scopeToTask.at,
    statusEventId: scopeToTask.id,
    reopened: {
      reason: 'task-cancelled',
      taskId: 'T-05',
      taskTitle: 'Audit log of sign-in events',
    },
  },
  events: [scopeEscalate, scopeToTask],
};

const scopeDecideReturn = decisionEvent(
  'd1000000-0000-4000-8000-000000000013',
  scopeChange,
  '2026-12-11T11:30:00.000Z',
  owner,
  {
    kind: 'decide',
    instruction: 'Drop SAML for these tenants; plan their move to OIDC in the design.',
    route: { kind: 'return', step: 'design' },
    stepTitle: 'Design',
  },
  scopeDecideFirst.id,
);

/** The first decision replaced by a decision with a return to Design. */
export const replacedDecisionNote: AgentNoteEntry = {
  note: scopeChange,
  state: {
    status: 'open',
    storedStatus: 'open',
    target: {},
    revision: scopeDecideReturn.id,
    changedAt: scopeDecideReturn.at,
    decision: {
      phase: 'awaiting-execution',
      escalation,
      raisedWith: scopeEscalate.id,
      current: {
        eventId: scopeDecideReturn.id,
        at: scopeDecideReturn.at,
        instruction: 'Drop SAML for these tenants; plan their move to OIDC in the design.',
        route: { kind: 'return', step: 'design', title: 'Design' },
      },
    },
  },
  events: [scopeEscalate, scopeDecideFirst, scopeDecideReturn],
};

const scopeSettle = decisionEvent(
  'd1000000-0000-4000-8000-000000000014',
  scopeChange,
  '2026-12-11T14:10:00.000Z',
  { kind: 'attempt', ...attempt('Design', 2) },
  {
    kind: 'resolve',
    resolution: 'implemented',
    reason:
      'The design drops SAML for the two tenants and adds their move to OIDC as a prerequisite section.',
    decision: scopeDecideReturn.id,
  },
  scopeDecideReturn.id,
);

/** The decision with a return carried out by the Design agent: settled, listed under Done. */
export const settledDecisionNote: AgentNoteEntry = {
  note: scopeChange,
  state: {
    status: 'done',
    storedStatus: 'done',
    target: {},
    revision: scopeSettle.id,
    changedAt: scopeSettle.at,
    statusEventId: scopeSettle.id,
    decision: {
      escalation,
      raisedWith: scopeEscalate.id,
      current: replacedDecisionNote.state.decision!.current!,
    },
  },
  events: [scopeEscalate, scopeDecideFirst, scopeDecideReturn, scopeSettle],
};

const ownerQuestion = {
  ...note({
    id: 'd2000000-0000-4000-8000-000000000001',
    kind: 'idea',
    title: 'Decide whether sign-in keeps the remember-me option',
    body: 'Security asked to drop remember-me; support wants to keep it for kiosks.',
    createdAt: '2026-12-11T08:00:00.000Z',
  }),
  schemaVersion: 2 as const,
  source: { kind: 'owner' as const, actorId: 'runtime:trusted-local', trust: 'local' as const },
};
const { actor: _ownerActor, ...ownerQuestionNote } = ownerQuestion;

const ownerEscalate = decisionEvent(
  'd2000000-0000-4000-8000-000000000011',
  ownerQuestionNote,
  ownerQuestionNote.createdAt,
  owner,
  { kind: 'escalate', reason: ownerQuestionNote.body },
);

/** Recorded by the owner with "Needs my decision": one History entry. */
export const ownerDecisionNote: AgentNoteEntry = {
  note: ownerQuestionNote,
  state: {
    status: 'open',
    storedStatus: 'open',
    target: {},
    revision: ownerEscalate.id,
    changedAt: ownerEscalate.at,
    decision: {
      phase: 'awaiting-owner',
      escalation: {
        eventId: ownerEscalate.id,
        at: ownerEscalate.at,
        reason: ownerQuestionNote.body,
      },
      raisedWith: ownerEscalate.id,
    },
  },
  events: [ownerEscalate],
};

/** The realistic notes, with the open-again one, for the details' before/after comparison. */
export const realisticNoteEntries: readonly AgentNoteEntry[] = [
  outboxNote,
  retryHeaderNote,
  reopenedNote,
  cookieNote,
];

/** A long title and body with a code block (the page must wrap them, also at 320 px). */
export const longNote = aboutTask(longBodyNote);

const sessionFixation = note({
  id: 'c1000000-0000-4000-8000-000000000001',
  kind: 'issue',
  title: 'The session id stays the same after sign-in',
  body: 'The exchange reuses the anonymous session id, so an id fixed before sign-in is valid after it.',
  createdAt: '2026-12-09T12:10:00.000Z',
});

const fixationPlan: AgentNoteEvent = {
  ...event(
    'c1000000-0000-4000-8000-000000000011',
    sessionFixation,
    '2026-12-09T17:00:00.000Z',
    owner,
    {
      kind: 'plan',
      taskIds: ['T-02', 'T-05'],
      taskTitles: ['Token exchange endpoint and session cookie', 'Audit log of sign-in events'],
    },
  ),
  schemaVersion: 3,
};

/** Given by the owner to two Tasks; the first one has done its part. */
export const plannedNote: AgentNoteEntry = {
  ...openEntryOf(sessionFixation),
  state: {
    ...openEntryOf(sessionFixation).state,
    target: { taskId: 'T-05' },
    plan: planIn('plan', ['T-02', 'T-05'], ['T-02']),
    revision: fixationPlan.id,
    changedAt: fixationPlan.at,
    statusEventId: fixationPlan.id,
  },
  events: [fixationPlan],
};

const cookieDomain = note({
  id: 'c4000000-0000-4000-8000-000000000001',
  kind: 'issue',
  title: 'The session cookie is sent to every subdomain',
  body: 'The cookie sets `Domain=.example.com`. It should stay on the application host.',
  createdAt: '2026-12-09T14:05:00.000Z',
});

const cookieDomainPlan: AgentNoteEvent = {
  ...event(
    'c4000000-0000-4000-8000-000000000011',
    cookieDomain,
    '2026-12-09T15:00:00.000Z',
    owner,
    {
      kind: 'plan',
      taskIds: ['T-02'],
      taskTitles: ['Token exchange endpoint and session cookie'],
    },
  ),
  schemaVersion: 3,
};

/** Given to one Task, whose agent has started since: in its work, not done. */
export const workingNote: AgentNoteEntry = {
  ...openEntryOf(cookieDomain),
  state: {
    ...openEntryOf(cookieDomain).state,
    target: { taskId: 'T-02' },
    plan: planIn('plan', ['T-02'], [], ['T-02']),
    revision: cookieDomainPlan.id,
    changedAt: cookieDomainPlan.at,
    statusEventId: cookieDomainPlan.id,
  },
  events: [cookieDomainPlan],
};

const clockSkew = note({
  id: 'c5000000-0000-4000-8000-000000000001',
  kind: 'issue',
  title: 'Tokens are refused when the clocks differ by a few seconds',
  body: 'The expiry check has no tolerance, so a server clock two seconds behind refuses fresh tokens.',
  createdAt: '2026-12-09T14:30:00.000Z',
});

const clockSkewPlan: AgentNoteEvent = {
  ...event('c5000000-0000-4000-8000-000000000011', clockSkew, '2026-12-09T15:10:00.000Z', owner, {
    kind: 'plan',
    taskIds: ['T-02'],
    taskTitles: ['Token exchange endpoint and session cookie'],
  }),
  schemaVersion: 3,
};

const clockSkewDeclined = event(
  'c5000000-0000-4000-8000-000000000012',
  clockSkew,
  '2026-12-10T10:20:00.000Z',
  { kind: 'attempt', ...attempt('Implementation', 2, 'T-02') },
  {
    kind: 'retarget',
    targetTaskId: null,
    reason: 'The check is in the shared token library, which this Task must not change.',
  },
  clockSkewPlan.id,
);

/** Given to a Task whose agent said it did not do it, and why. */
export const declinedNote: AgentNoteEntry = {
  ...openEntryOf(clockSkew),
  state: {
    ...openEntryOf(clockSkew).state,
    declined: {
      taskId: 'T-02',
      taskTitle: 'Token exchange endpoint and session cookie',
      reason: 'The check is in the shared token library, which this Task must not change.',
      eventId: clockSkewDeclined.id,
    },
    revision: clockSkewDeclined.id,
    changedAt: clockSkewDeclined.at,
  },
  events: [clockSkewPlan, clockSkewDeclined],
};

const postponedEntryOf = (
  value: AgentNote,
  id: string,
  until: 'later' | 'outside',
  reason: string,
): AgentNoteEntry => {
  const postponing: AgentNoteEvent = {
    ...event(id, value, '2026-12-09T17:20:00.000Z', owner, { kind: 'postpone', until, reason }),
    schemaVersion: 3,
  };
  const status = until === 'outside' ? 'outside' : 'open';

  return {
    note: value,
    state: {
      status,
      storedStatus: status,
      target: {},
      postponed: { until, eventId: id, reason },
      revision: id,
      changedAt: postponing.at,
      statusEventId: id,
    },
    events: [postponing],
  };
};

/** Put off until no Task has work left. */
export const postponedNote = postponedEntryOf(
  note({
    id: 'c2000000-0000-4000-8000-000000000001',
    kind: 'idea',
    title: 'Name the provider in the sign-in error',
    body: 'The error says “Sign-in failed” for every provider. Naming it would help support.',
    createdAt: '2026-12-09T12:40:00.000Z',
  }),
  'c2000000-0000-4000-8000-000000000011',
  'later',
  'After the error texts are final.',
);

const dueAgain = (entry: AgentNoteEntry): AgentNoteEntry => ({
  ...entry,
  state: { ...entry.state, postponed: { ...entry.state.postponed!, due: true } },
});

/** Postponed for later, and no Task has work left: they hold the completion. */
export const dueNotes: readonly AgentNoteEntry[] = [
  dueAgain(postponedNote),
  dueAgain(
    postponedEntryOf(
      note({
        id: 'c2000000-0000-4000-8000-000000000002',
        kind: 'issue',
        title: 'The sign-in page flickers while the provider list loads',
        body: 'The list appears after the button, so the button moves.',
        createdAt: '2026-12-09T12:55:00.000Z',
      }),
      'c2000000-0000-4000-8000-000000000012',
      'later',
      'After the sign-in button is done.',
    ),
  ),
];

/** Left to another piece of work: the Specification can be completed without it. */
export const outsideNote = postponedEntryOf(
  note({
    id: 'c3000000-0000-4000-8000-000000000001',
    kind: 'idea',
    title: 'Document the sign-in flow for new tenants',
    body: 'The onboarding guide still describes the password form.',
    createdAt: '2026-12-09T13:20:00.000Z',
  }),
  'c3000000-0000-4000-8000-000000000011',
  'outside',
  'Belongs to the documentation clean-up.',
);

/** Open notes in every state: new, came back, in conflict, planned; 2 done, 1 rejected. */
export const allNoteEntries: readonly AgentNoteEntry[] = [
  openNote,
  openEntryOf(sharedHelper),
  redirectNote,
  reopenedNote,
  conflictNote,
  taskCreatedNote,
  implementedNote,
  rejectedNote,
];

/** Every group of the list, with a decision request, a plan and both postponements. */
export const everyGroupEntries: readonly AgentNoteEntry[] = [
  ...allNoteEntries,
  ownerDecisionNote,
  declinedNote,
  fallbackNote,
  workingNote,
  plannedNote,
  postponedNote,
  outsideNote,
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

/** A decision asks the owner only when they can start an agent, or decide again. */
export const asksOwner = (carrier: DecisionCarrier | undefined): boolean =>
  ['start', 'change'].includes(ownerMoveOf(carrier, false) ?? '');

/** Why a note needs the owner, as the Runtime says it for the states these fixtures hold. */
function attentionOf({ state }: AgentNoteEntry): AgentNoteEntry['state']['attention'] {
  if (state.status !== 'open' || state.plan || (state.postponed && !state.postponed.due)) {
    return undefined;
  }

  if (state.decision) {
    return state.decision.phase === 'awaiting-owner'
      ? { kind: 'decide', reason: 'decision-requested' }
      : asksOwner(state.decision.carrier)
        ? { kind: 'decide', reason: 'decision-not-carried-out' }
        : state.decision.carrier?.kind === 'session' && state.decision.carrier.state === 'asks'
          ? { kind: 'decide', reason: 'decision-agent-asks' }
          : undefined;
  }

  return {
    kind: 'review',
    reason: state.postponed
      ? 'postponed-due'
      : state.declined
        ? 'task-declined'
        : ((state.reopened ?? state.fallback)?.reason ?? (state.diverged ? 'conflict' : 'new')),
  };
}

export const withAttention = (entry: AgentNoteEntry): AgentNoteEntry => {
  const attention = attentionOf(entry);

  return attention ? { ...entry, state: { ...entry.state, attention } } : entry;
};

/** The files of one note that do not read back: a merge left it broken and lost a change. */
export const unreadableNoteFiles: NonNullable<AgentNoteListResponse['unreadable']> = [
  {
    noteId: '5d6e7f80-9a0b-4c1d-8e2f-3a4b5c6d7e8f',
    path: 'docs/specs/single-sign-on/.execution/notes/5d6e7f80-9a0b-4c1d-8e2f-3a4b5c6d7e8f.yaml',
    reason: 'Nested mappings are not allowed in compact mappings at line 5, column 8',
  },
  {
    noteId: '5d6e7f80-9a0b-4c1d-8e2f-3a4b5c6d7e8f',
    path: 'docs/specs/single-sign-on/.execution/notes/5d6e7f80-9a0b-4c1d-8e2f-3a4b5c6d7e8f.99036406-85ce-4e3c-b1cb-692e95fe4c6b.yaml',
    reason:
      'The earlier change it follows is missing: 5d6e7f80-9a0b-4c1d-8e2f-3a4b5c6d7e8f.16fd499a-9332-49e9-b806-f63b01b74fbd.yaml. Restore the missing file from Git or from the checkout where it was made. If it cannot be recovered, the history of the note needs a manual repair.',
    cause: {
      code: 'changes-missing',
      files: ['5d6e7f80-9a0b-4c1d-8e2f-3a4b5c6d7e8f.16fd499a-9332-49e9-b806-f63b01b74fbd.yaml'],
    },
  },
];

/** The list read of these entries: all of them with their attention, and their counts. */
export function agentNoteListOf(entries: readonly AgentNoteEntry[]): AgentNoteListResponse {
  const notes = entries.map(withAttention);
  const count = (status: string) => notes.filter((entry) => entry.state.status === status).length;
  const attention = notes.filter((entry) => entry.state.attention).length;

  return {
    notes,
    counts: {
      open: count('open'),
      done: count('done'),
      rejected: count('rejected'),
      outside: count('outside'),
      attention,
      planned: count('open') - attention,
    },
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
  /** Note files that do not read back. */
  readonly unreadable?: AgentNoteListResponse['unreadable'];
  /** Every change is refused with this Runtime code (409). */
  readonly refuseChange?: string;
  /** One change of several notes leaves these out, as changed since they were read. */
  readonly refuseNotes?: readonly string[];
  /** What the owner's commit after a change reports (`postActions`). */
  readonly postActions?: readonly PostActionResult[];
  /** The commit state of a change's document operation (`commit`). */
  readonly commit?: CommitInfo;
  /** Step titles a decision's return names (the Runtime stores them with the change). */
  readonly stepTitles?: Readonly<Record<string, string>>;
  /** Who carries out a decision in place made here; absent: an agent of the Close step. */
  readonly carrier?: DecisionCarrier;
}

/** The words and the route of a Decide request: the owner's own, or those its answer stands for. */
function decidedBy(
  body: Extract<AgentNoteChangeRequest, { readonly action: 'decide' }>['body'],
  { state }: AgentNoteEntry,
): {
  readonly instruction: string;
  readonly route: AgentNoteDecisionRoute;
  readonly answer?: string;
} {
  if (!('answer' in body)) {
    return { instruction: body.instruction, route: body.route };
  }

  const asked = state.decision?.escalation;

  return body.answer === 'recommendation' && typeof asked?.recommendation === 'object'
    ? {
        instruction: asked.recommendation.text,
        route: asked.recommendedReturn
          ? { kind: 'return', step: asked.recommendedReturn.step }
          : { kind: 'in-place' },
        answer: body.answer,
      }
    : {
        instruction: DELEGATED_DECISION_INSTRUCTION,
        route: { kind: 'in-place' },
        answer: 'delegated',
      };
}

/** The decision part of a note's state after a change (#328 S2), as the Runtime folds it. */
function decisionAfter(
  current: AgentNoteEntry,
  stored: AgentNoteEvent,
  status: AgentNoteEntry['state']['status'],
  carrier: DecisionCarrier,
): AgentNoteEntry['state']['decision'] {
  const { change } = stored;
  const before = current.state.decision;
  if (change.kind === 'escalate') {
    return {
      ...before,
      phase: before?.current ? 'awaiting-execution' : 'awaiting-owner',
      escalation: {
        eventId: stored.id,
        at: stored.at,
        reason: change.reason,
        ...(change.recommendedReturn
          ? {
              recommendedReturn: {
                step: change.recommendedReturn,
                ...(change.stepTitle ? { title: change.stepTitle } : {}),
              },
            }
          : {}),
      },
    };
  }

  if (change.kind === 'decide') {
    const { conflict: _conflict, ...kept } = before ?? {};

    return {
      ...kept,
      phase: 'awaiting-execution',
      carrier,
      current: {
        eventId: stored.id,
        at: stored.at,
        instruction: change.instruction,
        ...(change.answer ? { answer: change.answer } : {}),
        route:
          change.route.kind === 'return'
            ? {
                kind: 'return',
                step: change.route.step,
                ...(change.stepTitle ? { title: change.stepTitle } : {}),
              }
            : { kind: 'in-place' },
      },
    };
  }

  if (!before) {
    return undefined;
  }

  const { phase: _phase, current: kept, ...rest } = before;
  const decided = change.kind === 'reject' ? undefined : kept;

  return {
    ...rest,
    ...(decided ? { current: decided } : {}),
    ...(status === 'open' ? { phase: decided ? 'awaiting-execution' : 'awaiting-owner' } : {}),
  };
}

export function createFixtureAgentNotesApi(
  initial: readonly AgentNoteEntry[],
  {
    failList = false,
    unreadable,
    refuseChange,
    refuseNotes = [],
    postActions,
    commit,
    stepTitles,
    carrier = { kind: 'step', step: 'close', title: 'Close' },
  }: FixtureAgentNotesOptions = {},
): AgentNotesApi {
  let entries = [...initial];
  const taskTitle = (taskId: string) => fixtureTasks[taskId]?.title ?? taskId;
  const revisionOf = (noteId: string) =>
    entries.find((entry) => entry.note.id === noteId)?.state.revision;
  const refused = (operation: string) =>
    Promise.reject(
      new ApiError({
        kind: 'conflict',
        operation,
        outcome: 'not-applied',
        retryable: false,
        status: 409,
        code: refuseChange,
        cause: new HttpClientError(refuseChange!, { kind: 'http', status: 409 }),
      }),
    );

  const api: AgentNotesApi = {
    list: () =>
      failList
        ? Promise.reject(new Error('The notes could not be read (story).'))
        : Promise.resolve({ ...agentNoteListOf(entries), ...(unreadable ? { unreadable } : {}) }),
    change: (_specId, noteId, { action, body }) => {
      if (refuseChange) {
        return refused(`notes.${action}`);
      }

      const at = new Date().toISOString();
      const index = entries.findIndex((entry) => entry.note.id === noteId);
      const current = entries[index]!;
      const { requestId, ...sent } = body;
      const decided = action === 'decide' ? decidedBy(body, current) : undefined;
      const fields = decided ?? sent;
      const titled =
        decided?.route.kind === 'return'
          ? stepTitles?.[decided.route.step]
          : action === 'escalate' && body.recommendedReturn
            ? stepTitles?.[body.recommendedReturn]
            : undefined;
      const change = {
        kind: action,
        ...fields,
        ...(action === 'plan' ? { taskTitles: body.taskIds.map(taskTitle) } : {}),
        ...(titled ? { stepTitle: titled } : {}),
      } as AgentNoteEventChange;
      const decisionEvent = action === 'decide' || action === 'escalate';
      const stored: AgentNoteEvent = {
        schemaVersion: decisionEvent ? 2 : action === 'plan' || action === 'postpone' ? 3 : 1,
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
            : action === 'postpone' && body.until === 'outside'
              ? 'outside'
              : action === 'retarget'
                ? current.state.storedStatus
                : 'open';
      const decision = decisionAfter(current, stored, status, carrier);
      const target =
        action === 'retarget'
          ? body.targetTaskId
            ? { taskId: body.targetTaskId }
            : {}
          : action === 'plan'
            ? { taskId: body.taskIds[0]! }
            : decisionEvent || action === 'postpone'
              ? {}
              : current.state.target;
      const {
        reopened: _reopened,
        diverged: _diverged,
        decision: _decision,
        fallback: _fallback,
        plan: _plan,
        postponed: _postponed,
        declined: _declined,
        ...kept
      } = current.state;
      const next: AgentNoteEntry = {
        ...current,
        state: {
          ...kept,
          status,
          storedStatus: status,
          target,
          revision: stored.id,
          changedAt: at,
          ...(action === 'retarget' || decisionEvent ? {} : { statusEventId: stored.id }),
          ...(decision ? { decision } : {}),
          ...(action === 'plan'
            ? {
                plan: {
                  by: 'plan' as const,
                  tasks: body.taskIds.map((taskId) => ({
                    taskId,
                    taskTitle: taskTitle(taskId),
                    progress: fixtureTasks[taskId]?.progress ?? ('waiting' as const),
                  })),
                },
              }
            : {}),
          ...(action === 'postpone'
            ? {
                postponed: {
                  until: body.until,
                  eventId: stored.id,
                  ...(body.reason ? { reason: body.reason } : {}),
                },
              }
            : {}),
          ...(!decisionEvent &&
          action !== 'plan' &&
          action !== 'postpone' &&
          current.state.fallback &&
          action !== 'retarget'
            ? { fallback: current.state.fallback }
            : {}),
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
    carryOut: (_specId, noteId) => {
      if (refuseChange) {
        return refused('notes.carryOut');
      }

      const sessionId = 'session-carries-out';
      entries = entries.map((entry) =>
        entry.note.id === noteId
          ? carriedBy(entry, {
              kind: 'session',
              state: 'working',
              startedBy: 'owner',
              sessionId,
              provider: 'codex',
              startedAt: new Date().toISOString(),
            })
          : entry,
      );

      return Promise.resolve({ sessionId, turnId: 'turn-1' });
    },
    changeMany: async (specId, { requestId, notes, change }) => {
      const { kind, ...fields } = change;
      const results: ChangeAgentNotesResult['notes'] = [];
      for (const [index, { noteId, revision }] of notes.entries()) {
        if (refuseNotes.includes(noteId) || revisionOf(noteId) !== revision) {
          results.push({
            noteId,
            kind: 'refused',
            code: 'WORKFLOW_NOTE_CHANGED',
            message: `The agent note "${noteId}" changed since it was read.`,
          });
          continue;
        }

        const { eventId, state } = await api.change(specId, noteId, {
          action: kind,
          body: {
            ...fields,
            requestId: `${requestId.slice(0, -4)}${String(index).padStart(4, '0')}`,
          },
        } as AgentNoteChangeRequest);
        results.push({ noteId, kind: 'recorded', eventId, state });
      }

      return {
        operationId: requestId,
        notes: results,
        ...(commit ? { commit } : {}),
        ...(postActions ? { postActions: [...postActions] } : {}),
      };
    },
    add: (_specId, { requestId, decision, ...fields }) => {
      if (refuseChange) {
        return refused('notes.add');
      }

      const at = new Date().toISOString();
      const noteId = `note-${requestId.slice(0, 8)}`;
      const created: AgentNote = {
        schemaVersion: 2,
        id: noteId,
        kind: fields.kind,
        title: fields.title,
        body: fields.body,
        createdAt: at,
        source: { kind: 'owner', actorId: 'runtime:trusted-local', trust: 'local' },
        target: fields.targetTaskId ? { taskId: fields.targetTaskId } : {},
        refs: fields.refs ?? [],
      };
      const escalation: AgentNoteEvent | undefined = decision
        ? {
            schemaVersion: 2,
            id: requestId,
            noteId,
            previous: null,
            at,
            author: owner,
            change: { kind: 'escalate', reason: fields.body },
          }
        : undefined;
      const entry: AgentNoteEntry = {
        note: created,
        state: {
          status: 'open',
          storedStatus: 'open',
          target: created.target,
          revision: escalation?.id ?? noteId,
          changedAt: at,
          ...(escalation
            ? {
                decision: {
                  phase: 'awaiting-owner',
                  escalation: { eventId: escalation.id, at, reason: fields.body },
                  raisedWith: escalation.id,
                },
              }
            : {}),
        },
        events: escalation ? [escalation] : [],
      };
      entries = [...entries, entry];
      const result: AddOwnerAgentNoteResult = {
        noteId,
        kind: 'recorded',
        note: entry,
        ...(commit ? { commit } : {}),
        ...(postActions ? { postActions: [...postActions] } : {}),
      };

      return Promise.resolve(result);
    },
  };

  return api;
}
