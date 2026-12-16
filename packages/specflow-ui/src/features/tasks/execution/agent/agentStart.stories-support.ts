import type {
  AgentLaunch,
  AgentOption,
  SessionOptions,
  SessionReuseOption,
} from '@nevo/specflow-contracts/workflow';

/*
 * The Runtime's answers about an agent for the step "Implementation" of the story Task, one per case
 * of Run with agent: shared by the stories and the component tests.
 */

export const SESSION_ID = 's-7f3a';
export const SESSION_TITLE = 'Implement token exchange';
/** An earlier Session of the same Task's workflow (the step group's), not the one in view. */
export const EARLIER_SESSION_ID = 's-41b0';
export const EARLIER_SESSION_TITLE = 'Review · attempt 1';

/**
 * Another Task of the same Specification, whose agent holds the checkout or left files behind: never
 * the story Task itself, whose page the dialog opens over.
 */
export const HOLDER_SESSION_ID = 's-2c9e';
export const HOLDER_SESSION_TITLE = 'Implement session refresh limits';
export const HOLDER_TASK = { taskId: 't-07', title: 'Rate-limit session refresh' } as const;

const fresh: AgentLaunch = {
  archetype: 'implementer',
  provider: 'claude',
  model: 'claude-sonnet',
  effort: 'high',
};

/** A Session the start could continue (ADR 0030), as the Runtime resolves it. */
export function reuseOption(
  sessionId: string,
  source: SessionReuseOption['source'],
  extra: Partial<SessionReuseOption> = {},
): SessionReuseOption {
  return {
    sessionId,
    source,
    origin: { step: 'implement', stepTitle: 'Implementation', attempt: 2 },
    available: true,
    launch: { ...fresh, model: 'claude-sonnet', effort: 'high' },
    ...extra,
  };
}

/** Only a new Session: no Session of the run can be continued (or there is none yet). */
export const onlyFresh: SessionOptions = {
  preferred: { kind: 'fresh' },
  canStartFresh: true,
  canReuseCurrent: false,
  reuse: [],
};

/** The reviewer's own policy refuses the author's Session: it is listed, never offered. */
const authorRefused = reuseOption(SESSION_ID, 'current', {
  available: false,
  reason: 'session-policy',
});

/** The step each case is about: a review's cases are a Review, the others are Implementation. */
export function stepOfAgentCase(agentCase: AgentCase): { id: string; title: string } {
  return agentCase === 'review' ||
    agentCase === 'review-model-unassigned' ||
    agentCase === 'review-agent-unassigned' ||
    agentCase === 'fresh-or-earlier'
    ? { id: 'review', title: 'Review' }
    : { id: 'implement', title: 'Implementation' };
}

export type AgentCase =
  | 'fresh'
  | 'reuse'
  | 'fresh-or-current'
  | 'fresh-or-earlier'
  | 'three-options'
  | 'reuse-busy'
  | 'review'
  | 'review-model-unassigned'
  | 'review-agent-unassigned'
  | 'dirty'
  | 'dirty-taken-over'
  | 'no-agent'
  | 'provider-not-ready'
  | 'model-not-offered'
  | 'session-gone'
  | 'checkout-busy'
  | 'agent-limit'
  | 'profile-missing';

/**
 * Hand to agent from the owner's own attempt while the owner's changes are not committed: the check
 * names them (the projection, which reads no Git, offers the fresh agent).
 */
export const ownerWorkOption: AgentOption = {
  kind: 'unavailable',
  reason: 'owner-work-uncommitted',
  paths: ['src/auth/refresh.ts', 'src/auth/refresh.test.ts'],
  count: 2,
  launch: fresh,
};

export const agentOptions: Record<AgentCase, AgentOption> = {
  fresh: {
    kind: 'available',
    launch: fresh,
    session: onlyFresh,
    baseline: 'unchecked',
    // The Runtime names the work mode a new Session of this launch runs in.
    workMode: { providerModeId: 'acceptEdits', title: 'Accept edits' },
  },
  // The step's group continues the Session in view (and it is the run's latest one).
  reuse: {
    kind: 'available',
    launch: fresh,
    session: {
      preferred: { kind: 'reuse', sessionId: SESSION_ID },
      canStartFresh: true,
      canReuseCurrent: true,
      reuse: [reuseOption(SESSION_ID, 'current')],
    },
    baseline: 'unchecked',
  },
  // No group: a new Session is preferred, the latest one may be continued.
  'fresh-or-current': {
    kind: 'available',
    launch: fresh,
    session: {
      preferred: { kind: 'fresh' },
      canStartFresh: true,
      canReuseCurrent: true,
      reuse: [reuseOption(SESSION_ID, 'current')],
    },
    baseline: 'unchecked',
  },
  // A re-review: the reviewer's own earlier Session is preferred; the author's is never its own.
  'fresh-or-earlier': {
    kind: 'available',
    launch: { ...fresh, archetype: 'reviewer' },
    session: {
      preferred: { kind: 'reuse', sessionId: EARLIER_SESSION_ID },
      canStartFresh: true,
      canReuseCurrent: false,
      reuse: [
        authorRefused,
        reuseOption(EARLIER_SESSION_ID, 'group', {
          origin: { step: 'review', stepTitle: 'Review', attempt: 1 },
        }),
      ],
    },
    baseline: 'unchecked',
  },
  // A second implementation after a review: the review's Session is the latest, the group's is the
  // implementation's earlier one; the owner may choose either, or a new Session.
  'three-options': {
    kind: 'available',
    launch: fresh,
    session: {
      preferred: { kind: 'reuse', sessionId: EARLIER_SESSION_ID },
      canStartFresh: true,
      canReuseCurrent: true,
      reuse: [
        reuseOption(SESSION_ID, 'current', {
          origin: { step: 'review', stepTitle: 'Review', attempt: 1 },
        }),
        reuseOption(EARLIER_SESSION_ID, 'group', {
          origin: { step: 'implement', stepTitle: 'Implementation', attempt: 1 },
        }),
      ],
    },
    baseline: 'unchecked',
  },
  // The group's Session is preferred but a Turn runs in it now: no silent new Session.
  'reuse-busy': {
    kind: 'available',
    launch: fresh,
    session: {
      preferred: { kind: 'reuse', sessionId: EARLIER_SESSION_ID },
      canStartFresh: true,
      canReuseCurrent: false,
      reuse: [
        reuseOption(EARLIER_SESSION_ID, 'group', {
          available: false,
          reason: 'session-busy',
          detail: 'A Turn is running in this Session now; it can be continued once it ends.',
        }),
      ],
    },
    baseline: 'unchecked',
  },
  // The reviewer (`own`): the author's Session is not its own, so a new one is the only choice.
  review: {
    kind: 'available',
    launch: { ...fresh, archetype: 'reviewer' },
    session: { ...onlyFresh, reuse: [authorRefused] },
    baseline: 'unchecked',
  },
  // #317: a review whose role names its agent but no model for it: the picker asks for the model
  // (the Engine said "no agent is chosen" before).
  'review-model-unassigned': {
    kind: 'available',
    launch: { ...fresh, archetype: 'reviewer', model: '' },
    session: { ...onlyFresh, reuse: [authorRefused] },
    modelRequired: true,
    baseline: 'unchecked',
  },
  // #317: the role names no preferred agent at all: nothing is preselected, the owner picks one.
  'review-agent-unassigned': {
    kind: 'available',
    launch: { archetype: 'reviewer', provider: '', model: '' },
    session: { ...onlyFresh, reuse: [authorRefused] },
    providerRequired: true,
    modelRequired: true,
    baseline: 'unchecked',
  },
  dirty: {
    kind: 'unavailable',
    reason: 'dirty-baseline',
    paths: ['package.json', 'scratch-notes.txt', 'src/auth/refresh.ts'],
    count: 3,
    launch: fresh,
  },
  // What the agent left in another Task's step the owner took over (dogfood 5, D8).
  'dirty-taken-over': {
    kind: 'unavailable',
    reason: 'dirty-baseline',
    paths: ['src/auth/exchange.ts', 'src/auth/exchange.test.ts'],
    count: 2,
    leftBy: {
      ended: 'taken-over',
      subject: { specId: 'sso', ...HOLDER_TASK },
      sessionId: HOLDER_SESSION_ID,
    },
    launch: fresh,
  },
  // The role is not defined (any more): no agent can be resolved. A role that names no preferred
  // agent is not this case: the owner chooses one (#317).
  'no-agent': { kind: 'unavailable', reason: 'archetype-missing' },
  'provider-not-ready': {
    kind: 'unavailable',
    reason: 'provider-not-ready',
    detail: 'Claude is not signed in on this machine. Sign in with the Claude CLI, then try again.',
    launch: fresh,
  },
  // The role's settings name a model the provider does not offer (dogfood #189:
  // `claude-opus-5-5` while Claude Code offers `opus`): no model is assigned and the owner chooses.
  'model-not-offered': {
    kind: 'available',
    launch: { ...fresh, model: '' },
    modelRequired: true,
    baseline: 'unchecked',
  },
  // The group's Session no longer exists: said, and a new Session only by the owner's choice.
  'session-gone': {
    kind: 'available',
    launch: fresh,
    session: {
      preferred: { kind: 'reuse', sessionId: SESSION_ID },
      canStartFresh: true,
      canReuseCurrent: false,
      reuse: [reuseOption(SESSION_ID, 'current', { available: false, reason: 'session-missing' })],
    },
    baseline: 'unchecked',
  },
  // Another Task of this Specification has an agent working in the same worktree: named by the
  // Task it works on and its Session (whose title names the step), never by a Session id.
  'checkout-busy': {
    kind: 'unavailable',
    reason: 'checkout-busy',
    detail:
      "The agent working on Rate-limit session refresh is working in this checkout; wait until it stops. Agents in other Specifications' worktrees do not block this one.",
    holder: {
      kind: 'agent-working',
      subject: { specId: 'sso', ...HOLDER_TASK },
      sessionId: HOLDER_SESSION_ID,
    },
    launch: fresh,
  },
  // Agents of three other Specifications work in their own worktrees: the project's limit.
  'agent-limit': {
    kind: 'unavailable',
    reason: 'agent-limit',
    detail:
      '3 agents are already working in this project, as many as it allows at once (sessions.maxConcurrentAgents: 3). This one can start when one of them stops.',
    launch: fresh,
  },
  // The archetype names an agent profile file the Specification's checkout does not have.
  'profile-missing': {
    kind: 'unavailable',
    reason: 'profile-missing',
    detail:
      'The agent profile of the archetype "implementer", .agents/skills/nevo-agents-implementer/SKILL.md, is not a file in the Specification\'s checkout (it is missing, a folder, a symbolic link or outside the repository), so the agent cannot read it. The Specification\'s branch may be older than the project\'s definitions. Update the branch from its integration branch (Update branch on the Repository page, or `nevo-specflow specs branch update`), add the file if no branch has it yet, or correct or remove "profile" in the agent archetype definition "implementer".',
    launch: fresh,
  },
};
