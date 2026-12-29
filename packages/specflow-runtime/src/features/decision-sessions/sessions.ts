import { workModeFor } from '@nevo/specflow-contracts/sessions';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { WorkflowError, carryOutAgentOf, type DecisionTry } from '@nevo/specflow-engine';

import { derivedId, oneLine, type AgentStepExecution } from '../agent-execution';
import type { RequestAuthorization } from '../auth';
import type { SessionCoordinator } from '../sessions';
import { AgentUnavailableError, WorkflowUnavailableError } from '../workflow';
import { decisionMessage } from './message';
import { roleThatAsked, type RoleOfSession } from './roles';
import type { DecisionStart, DecisionStartStore } from './store';

export interface DecisionSessionsDependencies {
  readonly store: DecisionStartStore;
  readonly readNote: (specId: string, noteId: string) => Promise<AgentNoteEntry>;
  readonly sessions: () =>
    | Pick<
        SessionCoordinator,
        | 'provider'
        | 'validate'
        | 'create'
        | 'start'
        | 'hasSession'
        | 'hasTurn'
        | 'turnEnding'
        | 'snapshot'
      >
    | undefined;
  readonly agents: Pick<AgentStepExecution, 'checkSession' | 'permissionsFor' | 'webOffer'>;
  readonly roleOfSession: RoleOfSession;
  /**
   * The check that the decision is still in force, for the admission of its Turn: it runs there with the
   * project's control lock held, so it takes none.
   */
  readonly inForce: (
    decision: Pick<CarryOutRequest, 'specId' | 'noteId' | 'decisionId'>,
  ) => Promise<() => Promise<void>>;
  /** Has the waiting commits of the checkout made; throws why an agent cannot start when they are not. */
  readonly commitsMade: (specId: string) => Promise<void>;
  readonly now?: () => Date;
}

export interface CarryOutRequest {
  readonly specId: string;
  readonly noteId: string;
  readonly decisionId: string;
  /** The same request of the owner again answers with the Session it started. */
  readonly requestId: string;
  readonly startedBy: DecisionStart['startedBy'];
  readonly principal: string;
  readonly authz?: RequestAuthorization;
  /** Another agent than the one that asked. */
  readonly agent?: { readonly provider: string; readonly model?: string; readonly effort?: string };
  /** Asked right before the start is written down; throws to give it up. */
  readonly stillWanted?: () => Promise<void>;
}

export type DecisionSessions = ReturnType<typeof createDecisionSessions>;

const READER = 'runtime-decision-sessions';

/** How often automation starts an agent for one decision when none ever ran, and how long it waits between. */
const AUTOMATIC_STARTS_MAX = 3;
const START_AGAIN_MS = 60_000;

/** `not-started`: it is proven that no agent ran for the start, so it was no try. */
type StartState = DecisionTry['state'] | 'not-started';

/**
 * The Sessions that carry out the owner's decisions no step of the workflow does. One way to start
 * them, for automation and for the owner. A start is written down before it is made, and a decision
 * has at most one at work. Automation makes one try per decision; a start no agent ran for is none.
 */
export function createDecisionSessions({
  store,
  readNote,
  sessions: coordinator,
  agents,
  roleOfSession,
  inForce,
  commitsMade,
  now = () => new Date(),
}: DecisionSessionsDependencies) {
  /** The Turns whose start is being made in this Runtime. */
  const starting = new Set<string>();

  /** What became of a start; `turns`: those of every start of its decision. */
  async function stateOf(start: DecisionStart, turns: ReadonlySet<string>): Promise<StartState> {
    if (start.refused) {
      return 'refused';
    }

    if (starting.has(start.turnId)) {
      return 'working';
    }

    const sessions = coordinator();
    if (!sessions) {
      return 'ended';
    }

    const { sessionId, turnId } = start;
    const recorded = await sessions.hasTurn(sessionId, turnId);
    if (!recorded && !(await sessions.hasSession(sessionId))) {
      // Without its Session nothing is proven: it may have been deleted after its agent ran.
      return 'refused';
    }

    // Also a later Turn: the owner may have sent the agent on.
    const { activeTurn, interaction, entries } = await sessions.snapshot(sessionId, READER);
    if (activeTurn !== undefined && activeTurn.state !== 'unknown') {
      return interaction?.turnId === activeTurn.turnId ? 'asks' : 'working';
    }

    // The owner may have had an agent work in the Session by hand, also when this Turn was never recorded.
    if (activeTurn !== undefined || !entries.every((entry) => turns.has(entry.turnId))) {
      return 'ended';
    }

    if (!recorded) {
      return 'not-started';
    }

    const { ending } = await sessions.turnEnding(sessionId, turnId);

    // The owner did not want an agent they stopped.
    return ending?.neverDispatched === true && !ending.stopRequested ? 'not-started' : 'ended';
  }

  /**
   * The last start of a decision that counts, and those of automation after it no agent ran for, the
   * latest first.
   */
  async function judged(starts: readonly DecisionStart[], decisionId: string) {
    const own = starts.filter((start) => start.decisionId === decisionId);
    const turns = new Set(own.map((start) => start.turnId));
    const notStarted: DecisionStart[] = [];
    for (const start of own.toReversed()) {
      const state = await stateOf(start, turns);
      if (state !== 'not-started') {
        return { last: { start, state }, notStarted };
      }

      if (start.startedBy === 'automation') {
        notStarted.push(start);
      }
    }

    return { notStarted };
  }

  /** The last try of each decision and what became of it. Takes no lock of the project. */
  async function tries(specId: string): Promise<ReadonlyMap<string, DecisionTry>> {
    const starts = await store.read(specId);
    const found = new Map<string, DecisionTry>();
    await Promise.all(
      [...new Set(starts.map((start) => start.decisionId))].map(async (decisionId) => {
        const { last, notStarted } = await judged(starts, decisionId);
        const [latest] = notStarted;
        const counts =
          last ??
          (latest && notStarted.length >= AUTOMATIC_STARTS_MAX
            ? { start: latest, state: 'refused' as const }
            : undefined);
        if (counts) {
          const { startedBy, sessionId, provider, startedAt } = counts.start;
          found.set(decisionId, { state: counts.state, startedBy, sessionId, provider, startedAt });
        }
      }),
    );

    return found;
  }

  /** Refuses a start of automation that comes too soon after one no agent ran for, with its reason. */
  async function assertNotTooSoon(notStarted: readonly DecisionStart[]): Promise<void> {
    const [latest] = notStarted;
    // Also after the clock was set back, instead of waiting until it has caught up.
    if (
      latest === undefined ||
      Math.abs(now().getTime() - Date.parse(latest.startedAt)) >= START_AGAIN_MS
    ) {
      return;
    }

    const ending = (await coordinator()?.turnEnding(latest.sessionId, latest.turnId))?.ending;

    throw new AgentUnavailableError(
      { kind: 'unavailable', reason: notStartedReason(ending?.error) },
      ending?.error?.message ?? 'The agent did not start. It is started again in a moment.',
    );
  }

  /** The start as it can be made now, checked: nothing is written. */
  async function prepare(request: CarryOutRequest) {
    const sessions = coordinator();
    if (!sessions) {
      throw new WorkflowUnavailableError();
    }

    const { specId, noteId } = request;
    const entry = await readNote(specId, noteId);
    const decision = decisionToCarryOut(entry, request);
    const asked = carryOutAgentOf(entry);
    const agent = request.agent ?? asked;
    if (!agent) {
      throw new AgentUnavailableError(
        { kind: 'unavailable', reason: 'provider-not-chosen' },
        'Choose the agent that carries out this decision.',
      );
    }

    const archetype = asked?.archetype ?? '';
    const option = await agents.checkSession(
      specId,
      {
        archetype,
        provider: agent.provider,
        model: agent.model ?? '',
        ...('effort' in agent && agent.effort !== undefined ? { effort: agent.effort } : {}),
      },
      request.authz,
    );
    if (option.kind === 'unavailable') {
      throw new AgentUnavailableError(option, option.detail ?? 'The agent cannot start now.');
    }

    const { provider, model, effort } = option.launch;
    if (!model) {
      throw new AgentUnavailableError(
        { kind: 'unavailable', reason: 'model-missing', launch: option.launch },
        'Choose the model of the agent that carries out this decision.',
      );
    }

    // The mode a new Session of a step gets, never the one of the Session that asked.
    const mode = workModeFor(sessions.provider(provider), model);
    const selection = {
      providerId: provider,
      mode: mode?.mode ?? ('workspace-write' as const),
      ...(mode ? { providerModeId: mode.providerModeId } : {}),
      modelId: model,
      ...(effort !== undefined ? { effort } : {}),
    };
    await sessions.validate(selection, { specId, productCommands: true });
    await commitsMade(specId);
    const role = await roleThatAsked(entry, specId, roleOfSession);

    return { sessions, entry, decision, archetype, role, selection };
  }

  async function carryOut(
    request: CarryOutRequest,
  ): Promise<{ readonly sessionId: string; readonly turnId: string; readonly again?: true }> {
    const { specId, noteId, decisionId, principal, startedBy } = request;
    // Automation makes one try, in one Session, but starts again when no agent ran for the last start.
    const before =
      startedBy === 'automation'
        ? (await store.read(specId)).filter(
            (start) => start.decisionId === decisionId && start.startedBy === startedBy,
          ).length
        : 0;
    const requestId = before > 0 ? `${request.requestId}:${String(before)}` : request.requestId;
    const sessionId = derivedId(request.requestId, 'session');
    const turnId = derivedId(requestId, 'turn');
    const invocationId = derivedId(requestId, 'invocation');
    if (startedBy === 'owner' && (await coordinator()?.hasTurn(sessionId, turnId))) {
      return { sessionId, turnId };
    }

    const { sessions, entry, decision, archetype, role, selection } = await prepare(request);
    const admissible = await inForce(request);
    const { allow } = await agents.permissionsFor({ archetype, provider: selection.providerId });
    const web = await agents.webOffer(role, selection.providerId);
    await request.stillWanted?.();
    const reserved: DecisionStart = {
      decisionId,
      noteId,
      sessionId,
      turnId,
      invocationId,
      provider: selection.providerId,
      ...(role ? { archetype: role } : {}),
      startedBy,
      startedAt: now().toISOString(),
    };
    let isReserved = false;
    const reserve = async (starts: readonly DecisionStart[]) => {
      const { last, notStarted } = await judged(starts, decisionId);
      if (last?.state === 'working' || last?.state === 'asks') {
        throw stateInvalid('An agent is carrying out this decision already.');
      }

      if (startedBy === 'automation') {
        if (last || notStarted.length >= AUTOMATIC_STARTS_MAX) {
          throw stateInvalid('Automation started an agent for this decision before.');
        }

        await assertNotTooSoon(notStarted);
      }

      starting.add(turnId);
      isReserved = true;

      return [...starts, reserved];
    };

    try {
      await store.update(specId, reserve);
      if (!(await sessions.hasSession(sessionId))) {
        await sessions.create(
          principal,
          {
            requestId: derivedId(request.requestId, 'session-request'),
            ...selection,
            title: oneLine(entry.note.title),
          },
          { specId, taskIds: [], origin: 'user' },
          { sessionId },
        );
      }

      await sessions.start(
        principal,
        sessionId,
        {
          requestId: derivedId(requestId, 'turn-request'),
          message: decisionMessage(specId, entry.note, decision, web),
          mode: selection.mode,
        },
        {
          ids: { turnId, invocationId },
          mustWrite: true,
          admissible,
          agentPermissions: { allow },
        },
      );
    } catch (error) {
      if (!isReserved) {
        throw error;
      }

      // An error can come after the Turn was sent; only its Session says whether it was.
      if (await sessions.hasTurn(sessionId, turnId)) {
        return { sessionId, turnId };
      }

      // Nothing was started, so this was no try.
      await store.update(specId, (starts) =>
        Promise.resolve(starts.filter((start) => start.turnId !== turnId)),
      );

      throw error;
    } finally {
      // Another request with the same id may be the one that is starting it.
      if (isReserved) {
        starting.delete(turnId);
      }
    }

    return { sessionId, turnId, ...(before > 0 ? { again: true } : {}) };
  }

  /** Writes down that automation has no agent for the decision: the owner chooses one. */
  async function leaveToOwner(specId: string, noteId: string, decisionId: string): Promise<void> {
    await store.update(specId, async (starts) =>
      (await judged(starts, decisionId)).last
        ? starts
        : [
            ...starts,
            {
              decisionId,
              noteId,
              sessionId: derivedId(decisionId, 'session'),
              turnId: derivedId(decisionId, 'turn'),
              invocationId: derivedId(decisionId, 'invocation'),
              provider: 'none',
              startedBy: 'automation',
              startedAt: now().toISOString(),
              refused: true,
            },
          ],
    );
  }

  return { tries, carryOut, leaveToOwner };
}

/** Why the agent of a start never ran, as the reason another one cannot start yet. */
function notStartedReason(
  error: { readonly code: string; readonly reason?: string } | undefined,
): 'agent-limit' | 'git-operation-in-progress' | 'provider-not-ready' | 'checkout-busy' {
  if (error?.reason === 'agent-limit' || error?.reason === 'git-operation-in-progress') {
    return error.reason;
  }

  return error?.code.startsWith('PROVIDER_') ? 'provider-not-ready' : 'checkout-busy';
}

const stateInvalid = (message: string) => new WorkflowError('WORKFLOW_NOTE_STATE_INVALID', message);

/** The decision in force, when an agent of its own may carry it out now. */
function decisionToCarryOut(
  { state }: AgentNoteEntry,
  { decisionId, startedBy }: Pick<CarryOutRequest, 'decisionId' | 'startedBy'>,
): { readonly eventId: string; readonly instruction: string } {
  const { current, carrier, phase } = state.decision ?? {};
  if (state.status !== 'open' || phase !== 'awaiting-execution' || current === undefined) {
    throw stateInvalid('There is no decision to carry out: the request is closed or not decided.');
  }

  if (current.eventId !== decisionId) {
    throw stateInvalid('The decision changed. Read the request again.');
  }

  switch (carrier?.kind) {
    case 'automation':
      return current;
    case 'session':
      throw stateInvalid('An agent is carrying out this decision already.');
    case 'step':
      throw stateInvalid(`The step "${carrier.title}" carries out this decision.`);
    case 'owner':
      switch (carrier.reason) {
        case 'automation-off':
        case 'automation-paused':
        case 'automation-unreadable':
        case 'not-carried-out':
        case 'no-agent':
          if (startedBy === 'owner') {
            return current;
          }

          throw stateInvalid('This decision waits for the owner.');
        case 'awaiting-confirmation':
          throw stateInvalid(
            'The result of a step is not confirmed or rejected yet. An agent can start after that.',
          );
        case 'person-working':
          throw stateInvalid('A person works on the current step. An agent can start after it.');
        case 'no-step':
          throw stateInvalid('No agent can carry out this decision now.');
      }

    // eslint-disable-next-line no-fallthrough -- every reason returns or throws
    default:
      throw stateInvalid('No agent can carry out this decision now.');
  }
}
