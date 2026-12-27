import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import type {
  AgentLaunch,
  AgentOption,
  AgentWorkLeftBy,
  CheckoutHold,
  SessionOptions,
  SessionReuseOption,
} from '@nevo/specflow-engine';
import { GIT_OPERATION_IN_PROGRESS, gitOperationRemedy } from '@nevo/specflow-engine';

/**
 * What the Runtime knows about starting an agent now, beyond the definitions (explain before
 * action). Read by `facts.ts`; judged here, purely.
 */
export interface AgentRuntimeFacts {
  /** The demo Runtime runs no agent. */
  readonly demo?: boolean;
  /** Managed Sessions with write support are enabled in this Runtime. */
  readonly sessions: boolean;
  /**
   * The readiness of the launch's provider; absent when the option has no launch. `checking`: not
   * ready only because the Runtime has not finished checking it yet (it just started).
   */
  readonly provider?: {
    readonly ready: boolean;
    readonly detail?: string;
    readonly checking?: true;
    /**
     * `provider-not-enabled`: in this Runtime (not a check result of the provider's own);
     * `provider-limit`: it stopped a Turn on its own limit, which resets at `until`;
     * `agent-unavailable`: that, for a caller who may not see limits.
     */
    readonly cause?: 'provider-not-enabled' | 'provider-limit' | 'agent-unavailable';
    readonly until?: string;
  };
  /** The Git operation the subject's checkout is in the middle of. */
  readonly gitOperation?: Unavailable['gitOperation'];
  /**
   * Another agent holds the subject's checkout (its Turn is unsettled), with the agent attempt that
   * holds it when one does.
   */
  readonly busy?: {
    readonly detail: string;
    readonly holder?: CheckoutHold;
    /** SpecFlow cannot tell whether the holder (without a known subject) still runs. */
    readonly cause?: 'holder-outcome-unknown';
  };
  /**
   * The project's limit of agents at once (`sessions.maxConcurrentAgents`) and how many work now in
   * other checkouts; reached when `running >= max`.
   */
  readonly agents?: {
    readonly running: number;
    readonly max: number;
    /**
     * How many of `running` are claims this Runtime does not run (a crash left them `admitted` or
     * `dispatched`): they keep their slot until their Session is recovered.
     */
    readonly awaitingRecovery?: number;
  };
  /**
   * The checkout's baseline refuses the Turn, with the paths it names (`owner-work-uncommitted`:
   * Hand to agent, the owner's uncommitted work; `owner-state-uncommitted`: a new attempt, workflow
   * state the start does not commit).
   */
  /**
   * The agent profile of the launch's archetype cannot be used in the subject's checkout: the
   * Engine's sentence, which says what to fix (`agentProfileProblem`). Read with the baseline.
   */
  readonly profile?: { readonly detail: string };
  readonly baseline?: {
    readonly reason:
      'dirty-baseline' | 'baseline-changed' | 'owner-work-uncommitted' | 'owner-state-uncommitted';
    /** What changed and the remedy, in plain words. */
    readonly detail?: string;
    readonly paths: readonly string[];
    readonly count: number;
    /** `dirty-baseline`: the ended agent attempt these paths are the work of, when it is known. */
    readonly leftBy?: AgentWorkLeftBy;
  };
}

type Unavailable = Extract<AgentOption, { kind: 'unavailable' }>;
type Available = Extract<AgentOption, { kind: 'available' }>;

/**
 * What an available option keeps when a Runtime reason blocks it: its launch and what that launch
 * leaves for the owner to choose (no agent or no model assigned), with what the default is worth. Whether the start can run now and
 * what is assigned are independent: a blocker never makes the role's settings look complete.
 */
export const launchOf = (
  option: AgentOption,
): Pick<
  Unavailable,
  | 'launch'
  | 'session'
  | 'recommendation'
  | 'stoppedProviders'
  | 'roleAgents'
  | 'providerRequired'
  | 'modelRequired'
> =>
  option.kind === 'available'
    ? {
        launch: option.launch,
        ...(option.session ? { session: option.session } : {}),
        ...(option.recommendation ? { recommendation: option.recommendation } : {}),
        ...(option.stoppedProviders ? { stoppedProviders: option.stoppedProviders } : {}),
        ...(option.roleAgents ? { roleAgents: option.roleAgents } : {}),
        ...(option.providerRequired ? { providerRequired: true as const } : {}),
        ...(option.modelRequired ? { modelRequired: true as const } : {}),
      }
    : {};

/**
 * Why no agent can start in this project now, in plain words, when the project's limit of agents at
 * once is reached (`running >= max`); `undefined` otherwise. One judgement for every start: Run with
 * agent and Continue (through {@link withRuntimeReasons}) and Create with an agent, before anything
 * exists.
 */
export function agentLimitDetail(agents: AgentRuntimeFacts['agents']): string | undefined {
  if (!agents || agents.running < agents.max) {
    return undefined;
  }

  const { running, max, awaitingRecovery = 0 } = agents;
  const held =
    awaitingRecovery === 0
      ? ''
      : awaitingRecovery === 1
        ? ' One of them is an attempt awaiting recovery after a crash: it keeps its slot until ' +
          'its Session is recovered (open it and use Check outcome).'
        : ` ${String(awaitingRecovery)} of them are attempts awaiting recovery after a crash: ` +
          'they keep their slots until their Sessions are recovered (open each and use Check ' +
          'outcome).';

  return (
    `${String(running)} agents are already working in this project, as many as it allows at ` +
    `once (sessions.maxConcurrentAgents: ${String(max)}). This one can start when one of them ` +
    `stops.${held}`
  );
}

/**
 * The agent option with the Runtime's reasons applied, in the order an owner resolves them: what the
 * definitions say first (unchanged), then the demo, Sessions that are off, an unfinished Git
 * operation or another agent in the subject's checkout, a provider that cannot run, the project's
 * limit of agents at once, the agent profile the agent could not read in the checkout, and the
 * checkout's baseline. The launch stays on an unavailable option, so the dialog can show which agent would run once the blocker is resolved.
 */
export function withRuntimeReasons(option: AgentOption, facts: AgentRuntimeFacts): AgentOption {
  if (option.kind === 'unavailable') {
    return option;
  }

  const unavailable = (reason: Unavailable['reason'], extra: Partial<Unavailable> = {}) =>
    ({ kind: 'unavailable', reason, ...extra, ...launchOf(option) }) as Unavailable;
  if (facts.demo) {
    return unavailable('demo', { detail: 'The demo runs no agent.' });
  }

  if (!facts.sessions) {
    return unavailable('provider-not-ready', {
      detail: 'Managed agent Sessions are not enabled in this Runtime.',
      cause: 'sessions-disabled',
    });
  }

  // Before the provider: a wait that holds for every agent, so another agent is no way around it.
  // The Git operation first: it stays when the agent in the checkout has stopped.
  if (facts.gitOperation) {
    return unavailable(GIT_OPERATION_IN_PROGRESS, {
      detail: `No agent can start: ${gitOperationRemedy(facts.gitOperation)}`,
      gitOperation: facts.gitOperation,
    });
  }

  if (facts.busy) {
    return unavailable('checkout-busy', {
      detail: facts.busy.detail,
      ...(facts.busy.holder ? { holder: facts.busy.holder } : {}),
      ...(facts.busy.cause ? { cause: facts.busy.cause } : {}),
    });
  }

  if (facts.provider && !facts.provider.ready) {
    return unavailable('provider-not-ready', {
      detail: facts.provider.detail ?? `The provider ${option.launch.provider} is not ready.`,
      ...(facts.provider.checking ? { checking: true as const } : {}),
      ...(facts.provider.cause ? { cause: facts.provider.cause } : {}),
      ...(facts.provider.until !== undefined ? { until: facts.provider.until } : {}),
    });
  }

  const limit = agentLimitDetail(facts.agents);
  if (limit !== undefined) {
    const { running = 0, awaitingRecovery = 0 } = facts.agents ?? {};

    return unavailable('agent-limit', {
      detail: limit,
      // No place becomes free by waiting.
      ...(awaitingRecovery >= running ? { cause: 'holder-outcome-unknown' as const } : {}),
    });
  }

  if (facts.profile) {
    return unavailable('profile-missing', { detail: facts.profile.detail });
  }

  if (facts.baseline) {
    return unavailable(facts.baseline.reason, {
      ...(facts.baseline.detail ? { detail: facts.baseline.detail } : {}),
      paths: facts.baseline.paths,
      count: facts.baseline.count,
      ...(facts.baseline.leftBy ? { leftBy: facts.baseline.leftBy } : {}),
    });
  }

  return option;
}

/**
 * A fresh launch's configured model as the provider offers it: by its id, or else by the entry that
 * runs it (an alias, `resolvedModelId`; not the provider's `default`, which may change), whose id
 * the launch then carries, its effort kept while that entry offers it. A model the provider does
 * not offer at all is no model: the owner picks one of the provider's own (`modelRequired`) and the
 * unknown id is never passed on. `offered`: the provider's models; absent or empty when it has not
 * listed them yet (not judged).
 */
export function withOfferedModel(
  option: Available,
  offered:
    | readonly Pick<
        ProviderDescriptor['models'][number],
        'modelId' | 'efforts' | 'resolvedModelId'
      >[]
    | undefined,
): Available {
  const configured = option.launch.model;
  if (!configured || !offered?.length || offered.some((model) => model.modelId === configured)) {
    return option;
  }

  const { effort, ...launch } = option.launch;
  const alias = offered.find(
    (model) => model.modelId !== 'default' && model.resolvedModelId === configured,
  );
  if (alias) {
    return {
      ...option,
      launch: {
        ...launch,
        model: alias.modelId,
        ...(effort !== undefined && alias.efforts.includes(effort) ? { effort } : {}),
      },
    };
  }

  // The configured effort stays as the suggestion for the model the owner picks.
  return { ...option, launch: { ...option.launch, model: '' }, modelRequired: true };
}

/**
 * The provider mode a continued Session runs in: its own `providerModeId` under the catalogue's
 * title, so Run with agent and Continue name it as the Session does; `undefined` when the Session has
 * none or the catalogue no longer lists it (its id is never shown as a title).
 */
export function sessionWorkMode(
  provider: Pick<ProviderDescriptor, 'providerModes'> | undefined,
  providerModeId: string | undefined,
): { readonly providerModeId: string; readonly title: string } | undefined {
  const mode = provider?.providerModes?.find((candidate) => candidate.modeId === providerModeId);

  return mode ? { providerModeId: mode.modeId, title: mode.title } : undefined;
}

/**
 * The provider, model and effort a new Session's start uses: the owner's choice over the agent
 * settings' (D18). A model named without an effort runs with that model's own default, as the client
 * showed it: the role's effort goes with the role's model. A continued Session keeps its own; the
 * start refuses a choice for it.
 */
export function chosenLaunch(
  launch: AgentLaunch,
  choice: { readonly provider?: string; readonly model?: string; readonly effort?: string },
): AgentLaunch {
  if (choice.provider === undefined && choice.model === undefined && choice.effort === undefined) {
    return launch;
  }

  const provider = choice.provider ?? launch.provider;
  const { effort: _effort, ...rest } = launch;
  const effort =
    choice.effort ??
    (provider === launch.provider && choice.model === undefined ? launch.effort : undefined);

  return {
    ...rest,
    provider,
    // Another provider has none of this one's models: it needs its own.
    model: choice.model ?? (provider === launch.provider ? launch.model : ''),
    ...(effort !== undefined ? { effort } : {}),
  };
}

/**
 * What the Runtime knows about an existing Session a new attempt could continue: whether it still
 * exists, whether a Turn runs in it now, whether its provider can run, and the agent it runs (its own
 * model, effort and work mode).
 */
export interface ReuseFacts {
  readonly exists: boolean;
  /** Archived Sessions are read-only: they take no Turn. */
  readonly archived?: boolean;
  /** `unknown`: SpecFlow cannot tell whether the Session's last Turn still runs. */
  readonly busy?: boolean | 'unknown';
  readonly provider?: AgentRuntimeFacts['provider'];
  readonly own?: {
    readonly model?: string;
    readonly effort?: string;
    readonly workMode?: { readonly providerModeId: string; readonly title: string };
  };
  readonly context?: NonNullable<SessionReuseOption['context']>;
}

/**
 * Whether the Session can never be continued again, so that it is no default (ADR 0030 decision 3):
 * it is gone or archived. A Session that only cannot be continued now (a Turn runs in it or may
 * still run, its provider is not ready) stays the default with its reason. This is the only place
 * that draws that line.
 */
export function neverContinuable(facts: ReuseFacts): boolean {
  return !facts.exists || facts.archived === true;
}

/**
 * A reuse option with what the Runtime knows applied (ADR 0030): the agent the Session really runs,
 * how full its context is, and why it cannot be continued now when the definitions allow it (missing,
 * archived, busy, its provider not ready). A reason the definitions gave stays first.
 */
export function withReuseFacts(option: SessionReuseOption, facts: ReuseFacts): SessionReuseOption {
  const { effort: _configured, ...launch } = option.launch;
  const own = facts.own;
  const known: SessionReuseOption = facts.context ? { ...option, context: facts.context } : option;
  const described: SessionReuseOption = own
    ? {
        ...known,
        // Its own selection, also when that names no model: never what an earlier attempt recorded.
        launch: {
          ...launch,
          model: own.model ?? '',
          ...(own.effort !== undefined ? { effort: own.effort } : {}),
        },
        ...(own.workMode ? { workMode: own.workMode } : {}),
      }
    : known;
  if (!option.available) {
    return described;
  }

  const refused = (reason: SessionReuseOption['reason'], detail: string): SessionReuseOption => ({
    ...described,
    available: false,
    reason,
    detail,
  });
  if (!facts.exists) {
    return refused('session-missing', 'This Session no longer exists.');
  }

  if (facts.archived) {
    return refused('session-archived', 'This Session is archived; unarchive it to continue it.');
  }

  if (facts.busy === 'unknown') {
    return refused(
      'session-outcome-unknown',
      'SpecFlow cannot tell whether the last Turn of this Session still runs; check its outcome first.',
    );
  }

  if (facts.busy) {
    return refused(
      'session-busy',
      'A Turn is running in this Session now; it can be continued once it ends.',
    );
  }

  if (facts.provider && !facts.provider.ready) {
    const { detail, cause, until } = facts.provider;

    return {
      ...refused(
        'provider-not-ready',
        detail ?? `The provider ${option.launch.provider} is not ready.`,
      ),
      ...(cause === 'provider-limit' || cause === 'agent-unavailable' ? { cause } : {}),
      ...(until !== undefined ? { until } : {}),
    };
  }

  return described;
}

/**
 * The Session options as the Runtime judged them: the choice made again (`chosen`, the Engine's
 * `recommendAgent`), with each listed option judged; `canReuseCurrent` follows them.
 */
export function withReuseOptions(
  session: SessionOptions,
  chosen: Pick<SessionOptions, 'preferred' | 'omitted'>,
  reuse: readonly SessionReuseOption[],
): SessionOptions {
  return {
    preferred: chosen.preferred,
    canStartFresh: session.canStartFresh,
    ...(chosen.omitted !== undefined ? { omitted: chosen.omitted } : {}),
    reuse,
    canReuseCurrent: reuse.some((entry) => entry.source === 'current' && entry.available),
  };
}
