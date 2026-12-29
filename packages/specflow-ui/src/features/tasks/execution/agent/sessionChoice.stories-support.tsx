import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  AGENT_STEP_EXECUTION_STEPS,
  type AgentStepExecutionStep,
  type OperationProgressEvent,
} from '@nevo/specflow-contracts/operations';
import type { ProviderDescriptor, SessionChange } from '@nevo/specflow-contracts/sessions';
import type {
  AgentOption,
  AgentStepExecutionRequest,
  SessionOptions,
  SessionReuseOption,
} from '@nevo/specflow-contracts/workflow';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowAppServices } from '../../../../services';
import { providerLimitsScenario } from '../../../sessions/limits/providerLimits.stories-support';
import type { FreshChoice } from '../../../sessions/start/choice/AgentSession';
import { managedProviders } from '../../../sessions/start/catalogue/providerDescriptors.stories-support';
import { refusal } from '../ProjectWorkflowExecution.stories-support';
import { workspaceResponse } from '../../pages/ProjectTaskAuthoring.stories-support';
import { AgentStartDialog } from './AgentStartDialog';
import type { SwitchFrom } from './switchAgent';
import { checkoutHeldBySession } from './agentStart.stories-support';

/*
 * "Review the breakdown" after the Specification went back to add Tasks: the reviewer worked in
 * other steps too, so its Sessions of the solution reviews can be continued as well.
 */

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function session(
  sessionId: string,
  [step, stepTitle, attempt]: readonly [string, string, number],
  minutes: number,
  agent: 'opus' | 'astra',
  extra: Partial<SessionReuseOption> = {},
): SessionReuseOption {
  return {
    sessionId,
    source: 'earlier',
    origin: { step, stepTitle, attempt, at: minutesAgo(minutes) },
    available: true,
    launch:
      agent === 'opus'
        ? { archetype: 'reviewer', provider: 'claude', model: 'claude-opus-5-5', effort: 'high' }
        : { archetype: 'reviewer', provider: 'codex', model: 'gpt-6.3-astra', effort: 'high' },
    ...extra,
  };
}

const solution = (attempt: number) => ['solution-review', 'Review the solution', attempt] as const;
const breakdown = (attempt: number) =>
  ['breakdown-review', 'Review the breakdown', attempt] as const;
// Only Codex reports how full its context is today.
const context = (occupiedTokens: number) => ({
  context: { occupiedTokens, capacityTokens: 272_000 },
});

/** Three Sessions, the newest preferred although it worked in another step. */
export const severalSessions: SessionOptions = {
  preferred: { kind: 'reuse', sessionId: 's-1' },
  canStartFresh: true,
  canReuseCurrent: false,
  reuse: [
    session('s-1', solution(3), 25, 'opus'),
    session('s-2', solution(1), 60 * 5, 'astra', context(168_000)),
    session('s-3', breakdown(1), 60 * 26, 'astra', context(84_000)),
  ],
};

/** As many Sessions as the Runtime lists, and three older ones it left out. */
export const longList: SessionOptions = {
  ...severalSessions,
  omitted: 3,
  reuse: Array.from({ length: 20 }, (_, index) =>
    session(
      `s-${String(index + 1)}`,
      index % 3 === 2
        ? breakdown(8 - Math.floor(index / 3))
        : solution(15 - index + Math.floor((index + 1) / 3)),
      25 + index * index * 40,
      index % 4 === 1 ? 'astra' : 'opus',
      index % 4 === 1 ? context(40_000 + index * 9_000) : {},
    ),
  ),
};

/** The same choice with Sessions (by position) that cannot be continued, and why. */
export function unavailableSessions(
  options: SessionOptions,
  reasons: Readonly<Record<number, SessionReuseOption['reason']>>,
  detail?: string,
): SessionOptions {
  return {
    ...options,
    reuse: options.reuse.map((entry, index) =>
      reasons[index]
        ? { ...entry, available: false, reason: reasons[index], ...(detail ? { detail } : {}) }
        : entry,
    ),
  };
}

const optionOf = (session: SessionOptions) =>
  ({
    kind: 'available',
    launch: {
      archetype: 'reviewer',
      provider: 'claude',
      model: 'claude-opus-5-5',
      effort: 'high',
    },
    session,
  }) satisfies AgentOption;

/** A play function dispatches it on `window`: the Turn that holds the checkout ends. */
export const TURN_ENDED = 'nevo-story-turn-ended';

/** The listed Session (by position) whose Turn holds the checkout, and whether it surely runs. */
export interface Held {
  readonly index: number;
  readonly outcome?: 'working' | 'unknown';
}

/** Everything about the answer a story may set; the rest is the reviewer's usual one. */
export type OfferedAgent = Partial<
  | Extract<AgentOption, { kind: 'available' }>
  | Omit<Extract<AgentOption, { kind: 'unavailable' }>, 'session'>
>;

const answering = (option: AgentOption, answer: OfferedAgent | undefined): AgentOption =>
  ({ ...option, ...answer }) as AgentOption;

const offeredWith = (options: SessionOptions, held: Held | undefined): AgentOption =>
  held ? checkoutHeldBySession(optionOf(options), held.index, held.outcome) : optionOf(options);

/** The stream of a start that is at `stage`, and stays there. */
async function* startingAt(
  stage: AgentStepExecutionStep,
  signal?: AbortSignal,
): AsyncGenerator<OperationProgressEvent> {
  const at = AGENT_STEP_EXECUTION_STEPS.indexOf(stage);
  yield {
    operationId: '00000000-0000-4000-8000-000000000001',
    kind: 'agent-step-execution',
    seq: 1,
    at: new Date().toISOString(),
    type: 'snapshot',
    status: 'running',
    steps: AGENT_STEP_EXECUTION_STEPS.map((id, index) => ({
      id,
      status: index < at ? 'done' : index === at ? 'running' : 'pending',
    })),
  } as OperationProgressEvent;
  await new Promise<void>((resolve) =>
    signal?.addEventListener('abort', () => resolve(), { once: true }),
  );
}

/**
 * The start dialog of "Review the breakdown" over a Runtime that offers `options`. `held`: a Session
 * holds the checkout until `TURN_ENDED`; `takenBy`: one takes it just before the start, which is
 * refused.
 */
export function SessionChoiceFixture({
  options,
  agent,
  limits = 'typical',
  providers = managedProviders,
  catalogueFails = false,
  cataloguePending = false,
  limitsLater,
  earlierEffort,
  changedTo,
  laterAgent,
  switchFrom,
  initialChoice,
  onStart,
  held,
  takenBy,
  startsAt,
}: {
  readonly options: SessionOptions;
  readonly agent?: OfferedAgent;
  readonly limits?: Parameters<typeof providerLimitsScenario>[0];
  readonly providers?: readonly ProviderDescriptor[];
  /** The proposed agent already worked on this Specification, with this effort. */
  readonly earlierEffort?: string;
  /** The agents' catalogue cannot be read. */
  readonly catalogueFails?: boolean;
  /** The agents' catalogue is still being read. */
  readonly cataloguePending?: boolean;
  /** What every read of the limits after the first one answers. */
  readonly limitsLater?: Parameters<typeof providerLimitsScenario>[0];
  /** The default changes just before a start that accepts it, which is refused. */
  readonly changedTo?: OfferedAgent;
  /** What every check after the first one answers. */
  readonly laterAgent?: OfferedAgent;
  readonly switchFrom?: SwitchFrom;
  /** The agent the owner chose before the dialog opened (in Create). */
  readonly initialChoice?: FreshChoice;
  readonly onStart?: (request: AgentStepExecutionRequest) => void;
  readonly held?: Held;
  readonly takenBy?: Held;
  /** The start never answers and tells that it is at this stage. */
  readonly startsAt?: AgentStepExecutionStep;
}) {
  const [{ client, services }] = useState(() => {
    const defaults = createSpecFlowAppServices();
    let offered = answering(offeredWith(options, held), agent);
    let shownLimits = limits;

    return {
      client: new QueryClient(),
      services: createSpecFlowAppServices({
        ...(startsAt
          ? {
              operationsApi: {
                ...defaults.operationsApi,
                watchProgress: (_url, signal) => startingAt(startsAt, signal),
              },
            }
          : {}),
        specificationApi: {
          getSpecificationWorkspace: async () => {
            const workspace = await workspaceResponse('draft-problems');

            return {
              ...workspace,
              sections: {
                ...workspace.sections,
                repository: {
                  state: 'available' as const,
                  data: {
                    repositoryName: 'acme-portal',
                    branch: 'nevo-1/single-sign-on',
                    attention: [],
                  },
                },
                sessions: {
                  state: 'available' as const,
                  data: {
                    items: [
                      ...options.reuse.map(({ sessionId, origin, launch }) => ({
                        id: sessionId,
                        title: `${origin.stepTitle} · attempt ${String(origin.attempt)}`,
                        status: 'quiet' as const,
                        taskIds: [],
                        providerId: launch.provider,
                        updatedAt: origin.at,
                        lastActivityAt: origin.at,
                      })),
                      ...(earlierEffort && agent?.launch
                        ? [
                            {
                              id: 's-earlier',
                              title: 'Review the solution · attempt 1',
                              status: 'quiet' as const,
                              taskIds: [],
                              providerId: agent.launch.provider,
                              modelId: agent.launch.model,
                              effort: earlierEffort,
                              agentStep: {
                                stepId: 'solution-review',
                                stepTitle: 'Review the solution',
                                attempt: 1,
                              },
                              updatedAt: minutesAgo(60),
                              lastActivityAt: minutesAgo(60),
                            },
                          ]
                        : []),
                    ],
                    attention: [],
                  },
                },
              },
            };
          },
        },
        managedSessionsApi: {
          ...defaults.managedSessionsApi,
          providers: () =>
            cataloguePending
              ? new Promise<never>(() => undefined)
              : catalogueFails
                ? Promise.reject(new Error('unavailable'))
                : Promise.resolve({ items: [...providers] }),
          providerLimits: () => {
            const answer = providerLimitsScenario(shownLimits);
            shownLimits = limitsLater ?? shownLimits;

            return Promise.resolve(answer);
          },
          async *watch(sessionId, _after, signal) {
            await new Promise<void>((resolve) => {
              window.addEventListener(TURN_ENDED, () => resolve(), { once: true, signal });
              signal.addEventListener('abort', () => resolve(), { once: true });
            });
            if (!signal.aborted) {
              offered = optionOf(options);
              yield {
                sessionId,
                eventSeq: 1,
                kind: 'turn',
                changes: { projection: { activeTurn: null } },
              } as unknown as SessionChange;
            }
          },
        },
        workflowExecutionApi: {
          ...defaults.workflowExecutionApi,
          ...(startsAt ? { agentExecutionEventsUrl: () => '/events' } : {}),
          checkAgentExecution: () => {
            const answer = { position: { step: 'breakdown-review' }, agent: offered };
            offered = answering(offered, laterAgent);

            return Promise.resolve(answer);
          },
          checkAgentInterrupt: () =>
            Promise.resolve({
              interrupt: {
                kind: 'available',
                work: 'commit',
                paths: ['src/auth/exchange.ts', 'src/auth/exchange.test.ts'],
                count: 2,
                digest: 'd'.repeat(64),
              },
              successor: { step: 'breakdown-review', agent: offered },
            }),
          startAgentExecution: (_subject, request) => {
            onStart?.(request);
            if (changedTo && request.asRecommended) {
              offered = answering(offered, changedTo);

              return Promise.reject(
                refusal('WORKFLOW_AGENT_UNAVAILABLE', {
                  details: {
                    agent: { ...offered, kind: 'unavailable', reason: 'recommendation-changed' },
                  },
                }),
              );
            }

            if (!takenBy) {
              return new Promise<never>(() => undefined);
            }

            offered = offeredWith(options, takenBy);

            return Promise.reject(
              refusal('WORKFLOW_AGENT_UNAVAILABLE', { details: { agent: offered } }),
            );
          },
        },
      }),
    };
  });

  return (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <AgentStartDialog
          subject={{ specId: 'sso' }}
          step={{ id: 'breakdown-review', title: 'Review the breakdown' }}
          archetype="reviewer"
          switchFrom={switchFrom}
          initialChoice={initialChoice}
          open
          onOpenChange={() => undefined}
        />
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}
