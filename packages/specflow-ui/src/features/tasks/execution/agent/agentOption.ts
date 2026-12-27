import type { GitOperation } from '@nevo/specflow-contracts/documents';
import type { AgentOption } from '@nevo/specflow-contracts/workflow';
import { workflowRefusalOf } from '../refusal';

/** The unavailable form of an agent option (its reason and the facts that explain it). */
export type UnavailableAgent = Extract<AgentOption, { kind: 'unavailable' }>;

/**
 * The agent role's name for people: the archetype id as words ("security-reviewer" becomes
 * "Security reviewer"). The projection carries the id only; no read model has a title for it yet.
 */
export function archetypeTitle(archetype: string): string {
  const words = archetype.replace(/[-_]+/g, ' ').trim();

  return words === '' ? archetype : words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Whether the Now block offers Run with agent: the step's executors include an agent. Unavailable
 * agents stay offered (the dialog explains why before anything is sent); only `not-an-executor`
 * means the step is not an agent's.
 */
export function offersAgent(option: AgentOption | undefined): boolean {
  return (
    option !== undefined && !(option.kind === 'unavailable' && option.reason === 'not-an-executor')
  );
}

/** The unfinished Git operation an agent waits for: it passes when that ends, whoever ends it. */
export function gitOperationOf(option: AgentOption | undefined): Partial<GitOperation> | undefined {
  return option?.kind === 'unavailable' && option.reason === 'git-operation-in-progress'
    ? (option.gitOperation ?? {})
    : undefined;
}

/** An agent option while `operation` is unfinished: what the Engine would answer now. */
export const waitingForGit = (operation: Partial<GitOperation>): UnavailableAgent => ({
  kind: 'unavailable',
  reason: 'git-operation-in-progress',
  ...(operation.kind
    ? { gitOperation: { kind: operation.kind, startedBy: operation.startedBy ?? 'git' } }
    : {}),
});

/** The reasons whose fix is a choice of agent and model in the project's agent settings. */
export const NO_AGENT_REASONS = [
  'archetype-missing',
  'provider-not-chosen',
  'model-missing',
] as const;

/** The refusals whose attribution is the agent option's blocker (the paths it names). */
const ATTRIBUTION_REASONS = {
  WORKFLOW_DIRTY_BASELINE: 'dirty-baseline',
  WORKFLOW_OWNER_WORK_UNCOMMITTED: 'owner-work-uncommitted',
  WORKFLOW_OWNER_STATE_UNCOMMITTED: 'owner-state-uncommitted',
} as const satisfies Record<string, UnavailableAgent['reason']>;

/**
 * The agent option a refused start leaves the dialog with: the refusal's own (`details.agent`), the
 * unfinished Git operation it names, or the uncommitted changes its attribution names (a dirty checkout, or the owner's work a hand to the
 * agent would give away). Another refusal says nothing about the agent.
 */
export function optionOfRefusal(error: unknown): AgentOption | undefined {
  const refusal = workflowRefusalOf(error);
  if (refusal.agent) {
    return refusal.agent;
  }

  if (refusal.gitOperation) {
    return waitingForGit(refusal.gitOperation);
  }

  const reason =
    refusal.code !== undefined && refusal.code in ATTRIBUTION_REASONS
      ? ATTRIBUTION_REASONS[refusal.code as keyof typeof ATTRIBUTION_REASONS]
      : undefined;
  if (reason !== undefined && refusal.attribution) {
    return {
      kind: 'unavailable',
      reason,
      paths: refusal.attribution.paths,
      count: refusal.attribution.count,
    };
  }

  return undefined;
}

/** Whether another agent could start where this one cannot: only this provider or model stops it. */
export const anotherAgentMayStart = (option: UnavailableAgent): boolean =>
  (NO_AGENT_REASONS as readonly string[]).includes(option.reason) ||
  (option.reason === 'provider-not-ready' &&
    !option.checking &&
    option.cause !== 'sessions-disabled');
