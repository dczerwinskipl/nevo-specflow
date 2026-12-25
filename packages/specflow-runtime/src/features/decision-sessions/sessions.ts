import { workModeFor } from '@nevo/specflow-contracts/sessions';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { WorkflowError, carryOutAgentOf, type DecisionTry } from '@nevo/specflow-engine';

import { derivedId, type AgentStepExecution } from '../agent-execution';
import type { RequestAuthorization } from '../auth';
import type { SessionCoordinator } from '../sessions';
import { AgentUnavailableError, WorkflowUnavailableError } from '../workflow';
import { decisionMessage } from './message';
import type { DecisionStart, DecisionStartStore } from './store';

export interface DecisionSessionsDependencies {
  readonly store: DecisionStartStore;
  readonly readNote: (specId: string, noteId: string) => Promise<AgentNoteEntry>;
  readonly sessions: () =>
    | Pick<
        SessionCoordinator,
        'provider' | 'validate' | 'create' | 'start' | 'hasSession' | 'hasTurn' | 'snapshot'
      >
    | undefined;
  readonly agents: Pick<AgentStepExecution, 'checkSession' | 'permissionsFor'>;
  readonly now?: () => Date;
}

export interface CarryOutRequest {
  readonly specId: string;
  readonly noteId: string;
  readonly decisionId: string;
  /** The same request again answers with the Session it started. */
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

/**
 * The Sessions that carry out the owner's decisions no step of the workflow does. One way to start
 * them, for automation and for the owner. A start is written down before it is made, and a decision
 * has at most one at work.
 */
export function createDecisionSessions({
  store,
  readNote,
  sessions: coordinator,
  agents,
  now = () => new Date(),
}: DecisionSessionsDependencies) {
  /** The Turns whose start is being made in this Runtime. */
  const starting = new Set<string>();

  async function stateOf(start: DecisionStart): Promise<DecisionTry['state']> {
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

    if (!(await sessions.hasTurn(start.sessionId, start.turnId))) {
      return 'refused';
    }

    // Also a later Turn: the owner may have sent the agent on.
    const { activeTurn, interaction } = await sessions.snapshot(start.sessionId, READER);
    if (activeTurn === undefined || activeTurn.state === 'unknown') {
      return 'ended';
    }

    return interaction?.turnId === activeTurn.turnId ? 'asks' : 'working';
  }

  /** The last start of each decision and what became of it. Takes no lock of the project. */
  async function tries(specId: string): Promise<ReadonlyMap<string, DecisionTry>> {
    const last = new Map((await store.read(specId)).map((start) => [start.decisionId, start]));

    return new Map(
      await Promise.all(
        [...last].map(async ([decisionId, start]) => {
          const { startedBy, sessionId, provider, startedAt } = start;
          const state = await stateOf(start);

          return [decisionId, { state, startedBy, sessionId, provider, startedAt }] as const;
        }),
      ),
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
    await sessions.validate(selection, { specId });

    return { sessions, entry, decision, archetype, selection };
  }

  async function carryOut(
    request: CarryOutRequest,
  ): Promise<{ readonly sessionId: string; readonly turnId: string }> {
    const { specId, noteId, decisionId, requestId, principal, startedBy } = request;
    const sessionId = derivedId(requestId, 'session');
    const turnId = derivedId(requestId, 'turn');
    if (await coordinator()?.hasTurn(sessionId, turnId)) {
      return { sessionId, turnId };
    }

    const { sessions, entry, decision, archetype, selection } = await prepare(request);
    const { allow } = await agents.permissionsFor({ archetype, provider: selection.providerId });
    await request.stillWanted?.();
    const reserved: DecisionStart = {
      decisionId,
      noteId,
      sessionId,
      turnId,
      provider: selection.providerId,
      startedBy,
      startedAt: now().toISOString(),
    };
    let isReserved = false;
    const reserve = async (starts: readonly DecisionStart[]) => {
      const last = starts.findLast((start) => start.decisionId === decisionId);
      const state = last && (await stateOf(last));
      if (state === 'working' || state === 'asks') {
        throw stateInvalid('An agent is carrying out this decision already.');
      }

      if (startedBy === 'automation' && last) {
        throw stateInvalid('Automation started an agent for this decision before.');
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
            requestId: derivedId(requestId, 'session-request'),
            ...selection,
            title: entry.note.title,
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
          message: decisionMessage(specId, entry.note, decision),
          mode: selection.mode,
        },
        {
          ids: { turnId, invocationId: derivedId(requestId, 'invocation') },
          mustWrite: true,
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

    return { sessionId, turnId };
  }

  /** Writes down that automation has no agent for the decision: the owner chooses one. */
  async function leaveToOwner(specId: string, noteId: string, decisionId: string): Promise<void> {
    await store.update(specId, (starts) =>
      Promise.resolve(
        starts.some((start) => start.decisionId === decisionId)
          ? starts
          : [
              ...starts,
              {
                decisionId,
                noteId,
                sessionId: derivedId(decisionId, 'session'),
                turnId: derivedId(decisionId, 'turn'),
                provider: 'none',
                startedBy: 'automation',
                startedAt: now().toISOString(),
                refused: true,
              },
            ],
      ),
    );
  }

  return { tries, carryOut, leaveToOwner };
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
        case 'not-carried-out':
        case 'no-agent':
          if (startedBy === 'owner') {
            return current;
          }

          throw stateInvalid('This decision waits for the owner.');
        case 'awaiting-confirmation':
          throw stateInvalid(
            'The result of a step waits for your confirmation. Decide on it first.',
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
