/**
 * The messages of a branch update (#264, ADR 0038 D7) and the SpecFlow trailers a commit list reads
 * back. Pure.
 *
 * Agent attribution has one format for every Engine commit an agent's work went into: the attempt
 * commit carries `Nevo-Model: <model id>` (`workflow/agent/finalize/attempt-commit/message.ts`); a
 * merge commit whose conflicts agents resolved carries, for every resolver Session and every agent
 * its Turns ran, `Nevo-Resolver-Session: <session id>`, then `Nevo-Provider: <provider id>` and
 * `Nevo-Model: <model id>` of each agent, in that order. {@link parseSpecFlowTrailers} reads both.
 */
import { integrationName } from '../integration-branch';
import type { BranchUpdatePlan, ConflictKind, ResolverRecord } from './model';

const short = (sha: string): string => sha.slice(0, 12);

/** What the message says of the update. */
type DescribedUpdate = Pick<
  BranchUpdatePlan,
  'occupants' | 'branch' | 'integration' | 'base' | 'bridge' | 'merged'
>;

export interface BranchUpdateMessageInput {
  readonly plan: DescribedUpdate;
  /** How many paths the pinned conflict set C holds. */
  readonly conflicts: number;
  /** Every resolver Session recorded, in order. */
  readonly resolvers: readonly ResolverRecord[];
  /** How many paths outside C the owner included. */
  readonly included: number;
  /** The conflicts of C the owner accepted as Git left them (none of them has markers). */
  readonly accepted?: readonly { readonly path: string; readonly kind: ConflictKind }[];
}

/** Most accepted paths the body names one by one; the trailer counts them all. */
const ACCEPTED_NAMED = 20;

export interface BranchUpdateMessage {
  readonly subject: string;
  readonly body: string;
  /** The trailer lines (`Nevo-Key: value`) in order, the resolver attribution last. */
  readonly trailers: readonly string[];
}

/** The resolver Sessions that ran at least one Turn: only they resolved anything. */
function resolversWithAgents(resolvers: readonly ResolverRecord[]): readonly ResolverRecord[] {
  return resolvers.filter((resolver) => resolver.agents.length > 0);
}

const agentName = (agent: { readonly provider: string; readonly model?: string }): string =>
  agent.model !== undefined ? `${agent.provider} · ${agent.model}` : agent.provider;

/** The resolver attribution as trailer lines, in order: each Session, then each of its agents. */
export function resolverTrailerLines(resolvers: readonly ResolverRecord[]): readonly string[] {
  return resolversWithAgents(resolvers).flatMap((resolver) => [
    `Nevo-Resolver-Session: ${resolver.sessionId}`,
    ...resolver.agents.flatMap((agent) => [
      `Nevo-Provider: ${agent.provider}`,
      ...(agent.model !== undefined ? [`Nevo-Model: ${agent.model}`] : []),
    ]),
  ]);
}

const assumedIntegrated = ({ base, bridge, merged }: DescribedUpdate): readonly string[] =>
  merged !== undefined
    ? merged.changes.map(({ headCommit }) => headCommit)
    : base === 'start-point' && bridge !== undefined
      ? [bridge.startCommit]
      : [];

/** The merge commit's subject, body and trailers. */
export function branchUpdateMessage(input: BranchUpdateMessageInput): BranchUpdateMessage {
  const { plan } = input;
  const integration = plan.integration;
  const resolvers = resolversWithAgents(input.resolvers);
  const accepted = input.accepted ?? [];
  const agents = resolvers.flatMap((resolver) =>
    resolver.agents.map((agent) => `${agentName(agent)} in Session ${resolver.sessionId}`),
  );
  const lines = [
    `Brings ${plan.branch} up to date with ${integrationName(integration)} at ${short(integration.commit)}.`,
    ...(plan.merged !== undefined
      ? [
          `${integrationName(integration)} already has the work of this branch up to ${short(plan.merged.changes.at(-1)!.headCommit)}.`,
          ...(plan.merged.takenBack === undefined
            ? []
            : [
                plan.merged.takenBack === 'keep'
                  ? 'The owner kept here what was taken back there since.'
                  : 'The owner removed here too what was taken back there since.',
              ]),
        ]
      : []),
    ...(plan.base === 'start-point' && plan.bridge !== undefined
      ? [
          `Merged from the start point ${short(plan.bridge.startCommit)}: the owner confirmed ` +
            `${integrationName(integration)} already contains its work.`,
        ]
      : []),
    ...(input.conflicts === 0
      ? []
      : agents.length === 0
        ? [`Conflicts: ${String(input.conflicts)}, resolved by the owner.`]
        : [
            `Conflicts: ${String(input.conflicts)}, resolved with ${
              agents.length === 1 ? 'agent' : 'agents'
            } ${agents.join('; ')}, continued by the owner.`,
          ]),
    ...(accepted.length > 0
      ? [
          // Each with its kind: an accepted deletion is not a version kept.
          `Accepted by the owner as resolved: ${accepted
            .slice(0, ACCEPTED_NAMED)
            .map((entry) => `${entry.path} (${entry.kind})`)
            .join(', ')}` +
            (accepted.length > ACCEPTED_NAMED
              ? ` and ${String(accepted.length - ACCEPTED_NAMED)} more.`
              : '.'),
        ]
      : []),
    ...(input.included > 0
      ? [`Also includes ${String(input.included)} changed paths the owner included.`]
      : []),
  ];

  return {
    subject: `spec(update): merge ${integrationName(integration)} into ${plan.branch}`,
    body: lines.join('\n'),
    trailers: [
      'Nevo-Action: branch-update',
      ...plan.occupants.map((specId) => `Nevo-Spec: ${specId}`),
      `Nevo-Integration: ${integrationName(integration)}`,
      `Nevo-Integration-Commit: ${integration.commit}`,
      `Nevo-Base: ${plan.merged !== undefined ? 'merged' : plan.base}`,
      ...assumedIntegrated(plan).map((commit) => `Nevo-Assumes-Integrated: ${commit}`),
      ...(plan.merged?.takenBack !== undefined
        ? [`Nevo-Taken-Back: ${plan.merged.takenBack}`]
        : []),
      ...(input.conflicts > 0 ? [`Nevo-Conflicts: ${String(input.conflicts)}`] : []),
      ...(input.included > 0 ? [`Nevo-Included: ${String(input.included)}`] : []),
      ...(accepted.length > 0 ? [`Nevo-Accepted-As-Is: ${String(accepted.length)}`] : []),
      ...resolverTrailerLines(input.resolvers),
    ],
  };
}

/**
 * The bridge commit's subject and trailers (ADR 0038 D11). `startCommit`: what the integration branch
 * is taken to contain; absent when the bridge only changes files of it (ADR 0048).
 */
export function bridgeMessage(
  plan: Pick<BranchUpdatePlan, 'integration'>,
  startCommit: string | undefined,
): { readonly subject: string; readonly trailers: Readonly<Record<string, string>> } {
  if (startCommit === undefined) {
    return {
      subject: `spec(update): ${integrationName(plan.integration)} with what the branch keeps`,
      trailers: {},
    };
  }

  return {
    subject: `spec(update): treat ${integrationName(plan.integration)} as containing ${short(startCommit)} (squash-merged)`,
    trailers: { 'Nevo-Assumes-Integrated': startCommit },
  };
}

/** An agent as a commit's trailers name it. */
export interface TrailerAgent {
  readonly provider?: string;
  readonly model?: string;
}

/** The SpecFlow facts of one commit's trailer block. */
export interface SpecFlowTrailers {
  readonly kind?: string;
  readonly action?: string;
  readonly operationId?: string;
  /** The agent attempt (`Nevo-Attempt`), with its step and number (`Nevo-Step: <step>#<n>`). */
  readonly attempt?: {
    readonly attemptId: string;
    readonly step?: string;
    readonly number?: number;
  };
  readonly taskId?: string;
  /** `Nevo-Spec` values (a branch update names every occupant). */
  readonly specIds: readonly string[];
  /** The agent of an attempt commit (`Nevo-Model` outside a resolver group). */
  readonly agent?: TrailerAgent;
  /** The resolver Sessions of a branch update merge, each with its agents. */
  readonly resolvers: readonly {
    readonly sessionId: string;
    readonly agents: readonly TrailerAgent[];
  }[];
  /** `Nevo-Integration` (`main`, `origin/main`) and `Nevo-Integration-Commit` of a branch update. */
  readonly integration?: { readonly branch: string; readonly commit?: string };
  readonly conflicts?: number;
}

/**
 * Reads the SpecFlow facts of a commit from its trailer lines (`Key: value`, the real trailer block
 * as `git log --format=%(trailers:only,unfold)` gives it), in order. Unknown keys are ignored.
 */
export function parseSpecFlowTrailers(lines: readonly string[]): SpecFlowTrailers {
  let kind: string | undefined;
  let action: string | undefined;
  let operationId: string | undefined;
  let attemptId: string | undefined;
  let step: string | undefined;
  let taskId: string | undefined;
  let integrationBranch: string | undefined;
  let integrationCommit: string | undefined;
  let conflicts: number | undefined;
  const specIds: string[] = [];
  const resolvers: { sessionId: string; agents: TrailerAgent[] }[] = [];
  const loose: TrailerAgent[] = [];
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon <= 0) {
      continue;
    }

    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (value === '') {
      continue;
    }

    const group = resolvers.at(-1);
    switch (key) {
      case 'nevo-kind':
        kind ??= value;
        break;
      case 'nevo-action':
        action ??= value;
        break;
      case 'nevo-operation':
        operationId ??= value;
        break;
      case 'nevo-attempt':
        attemptId ??= value;
        break;
      case 'nevo-step':
        step ??= value;
        break;
      case 'nevo-task':
        taskId ??= value;
        break;
      case 'nevo-spec':
        specIds.push(value);
        break;
      case 'nevo-integration':
        integrationBranch ??= value;
        break;
      case 'nevo-integration-commit':
        integrationCommit ??= value;
        break;
      case 'nevo-conflicts':
        conflicts ??= /^\d+$/u.test(value) ? Number(value) : undefined;
        break;
      case 'nevo-resolver-session':
        resolvers.push({ sessionId: value, agents: [] });
        break;
      case 'nevo-provider':
        (group ? group.agents : loose).push({ provider: value });
        break;
      case 'nevo-model': {
        const agents = group ? group.agents : loose;
        const last = agents.at(-1);
        if (last !== undefined && last.model === undefined) {
          agents[agents.length - 1] = { ...last, model: value };
        } else {
          agents.push({ model: value });
        }

        break;
      }
    }
  }

  const stepMatch = step !== undefined ? /^(.+)#(\d+)$/u.exec(step) : null;

  return {
    ...(kind !== undefined ? { kind } : {}),
    ...(action !== undefined ? { action } : {}),
    ...(operationId !== undefined ? { operationId } : {}),
    ...(attemptId !== undefined
      ? {
          attempt: {
            attemptId,
            ...(stepMatch
              ? { step: stepMatch[1]!, number: Number(stepMatch[2]) }
              : step !== undefined
                ? { step }
                : {}),
          },
        }
      : {}),
    ...(taskId !== undefined ? { taskId } : {}),
    specIds,
    ...(loose[0] !== undefined ? { agent: loose[0] } : {}),
    resolvers,
    ...(integrationBranch !== undefined
      ? {
          integration: {
            branch: integrationBranch,
            ...(integrationCommit !== undefined ? { commit: integrationCommit } : {}),
          },
        }
      : {}),
    ...(conflicts !== undefined ? { conflicts } : {}),
  };
}
