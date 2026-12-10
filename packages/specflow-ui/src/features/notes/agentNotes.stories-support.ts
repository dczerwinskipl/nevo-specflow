import type { AgentNote } from '@nevo/specflow-contracts/documents';
import type { AgentNoteListResponse } from '@nevo/specflow-contracts/notes';

const actor = { archetype: 'implementer', provider: 'claude', model: 'claude-opus-5-5' };

/**
 * Three notes as agents record them: an issue about another Task and an idea about the whole
 * Specification from workflow steps, and an issue from a conversation about the Specification (a
 * Session outside any step: `session-review` is one of the Overview's Sessions).
 */
export const agentNotesFixture: readonly AgentNote[] = [
  {
    schemaVersion: 1,
    id: '0f6b3c1e-8d2a-4f7b-9c1d-2e3f4a5b6c7d',
    kind: 'issue',
    title: 'Session refresh has no rate limit on the token endpoint',
    body: '## What I saw\n\nWhile wiring the session cookie I noticed that `POST /auth/refresh` accepts any number of calls.\n\n- A stolen refresh token can be replayed without limit.\n- This is outside my Task; the rate-limit Task owns it.',
    source: {
      step: 'implement',
      stepTitle: 'Implementation',
      attempt: 1,
      attemptId: 'a1b2c3d4-0000-4000-8000-000000000001',
      sessionId: 'session-1',
      taskId: 'T-02',
    },
    target: { taskId: 'T-07' },
    refs: [{ path: 'src/auth/refresh.ts', line: 18, endLine: 31 }, { path: 'docs/auth.md' }],
    createdAt: '2026-12-09T08:40:00.000Z',
    actor,
  },
  {
    schemaVersion: 1,
    id: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d',
    kind: 'idea',
    title: 'Share one token refresh helper between the web and CLI clients',
    body: 'Both clients repeat the same retry-on-401 logic.',
    source: {
      step: 'implement',
      stepTitle: 'Implementation',
      attempt: 2,
      attemptId: 'a1b2c3d4-0000-4000-8000-000000000002',
      sessionId: 'session-2',
      taskId: 'T-02',
    },
    target: {},
    refs: [],
    createdAt: '2026-12-09T09:05:00.000Z',
    actor,
  },
  {
    schemaVersion: 1,
    id: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f',
    kind: 'issue',
    title: 'The redirect allowlist accepts any subdomain',
    body: 'The return URL check matches `*.example.com`, so a takeover of any subdomain becomes an open redirect.',
    source: { kind: 'session', sessionId: 'session-review' },
    target: { taskId: 'T-04' },
    refs: [{ path: 'src/auth/return-url.ts', line: 7 }],
    createdAt: '2026-12-09T10:20:00.000Z',
    actor: { provider: 'claude', model: 'claude-opus-5-5' },
  },
];

/** The list answer of `notes` as never changed since they were recorded: open, about their own target. */
export const agentNoteListOf = (notes: readonly AgentNote[]): AgentNoteListResponse => ({
  notes: notes.map((note) => ({
    note,
    events: [],
    state: {
      status: 'open',
      storedStatus: 'open',
      target: note.target,
      revision: note.id,
      changedAt: note.createdAt,
    },
  })),
  total: notes.length,
  counts: { open: notes.length, done: 0, rejected: 0 },
});
