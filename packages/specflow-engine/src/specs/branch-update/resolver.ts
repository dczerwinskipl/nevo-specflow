/**
 * The resolver of an update's conflicts (#264): the Session chosen, the agents its Turns ran, the Turn holding the checkout.
 */
import type { SpecFlowEngine } from '../../application';
import { type ClaimHolder } from '../durable/claims';
import {
  BranchUpdateMovedError,
  transitionBranchUpdateJournal,
  transitionBranchUpdateJournalInLock,
} from './journal-store';
import {
  BRANCH_UPDATE_MAX_RESOLVER_AGENTS,
  BRANCH_UPDATE_MAX_RESOLVERS,
  branchUpdateError,
  currentResolver,
  type BranchUpdateJournal,
} from './model';
import { assertNoTurn, nowIso, turnHolder } from './steps';
import { type BranchUpdateOperationView, openJournal, viewOf } from './operation-view';

/**
 * Records `sessionId` as the resolver of the update's conflicts (Resolve with agent): from now on
 * its Turns bound to this operation are admitted in the checkout (`branchUpdateAdmitsTurn`).
 * Choosing another Session adds a record: every resolver stays for the attribution. Refused while
 * a Turn holds the checkout.
 */
export async function recordBranchUpdateResolver(
  engine: SpecFlowEngine,
  input: { readonly specId: string; readonly operationId: string; readonly sessionId: string },
): Promise<BranchUpdateOperationView> {
  if (input.sessionId.length === 0 || input.sessionId.length > 256) {
    throw branchUpdateError('BRANCH_UPDATE_INVALID', 'A Session id is required.');
  }

  const journal = await openJournal(engine, input.specId, input.operationId);
  const next = await transitionBranchUpdateJournal(
    engine.context,
    journal.operationId,
    ['conflicts'],
    'conflicts',
    (current) => {
      if (!addsResolver(current, input.sessionId)) {
        return {};
      }

      return {
        resolvers: [
          ...current.resolvers,
          { sessionId: input.sessionId, recordedAt: nowIso(), agents: [] },
        ],
      };
    },
    nowIso(),
    { beforePublish: () => assertNoTurn(engine, journal.plan.workspaceId, 'BRANCH_UPDATE_BUSY') },
  ).catch(movedToRefusal);

  return viewOf(engine, next);
}

/**
 * The checks {@link recordBranchUpdateResolver} makes, without recording: the update waits in
 * `conflicts`, it can record the Session and no Turn holds the checkout. Resolve with agent runs it
 * before it creates a Session, so a refusal never leaves one behind.
 */
export async function checkBranchUpdateResolver(
  engine: SpecFlowEngine,
  input: { readonly specId: string; readonly operationId: string; readonly sessionId: string },
): Promise<void> {
  const journal = await openJournal(engine, input.specId, input.operationId);
  if (journal.stage !== 'conflicts') {
    throw branchUpdateError(
      'BRANCH_UPDATE_STATE_INVALID',
      `The branch update is ${journal.stage}, not waiting for its conflicts.`,
      { stage: journal.stage },
    );
  }

  addsResolver(journal, input.sessionId);
  await assertNoTurn(engine, journal.plan.workspaceId, 'BRANCH_UPDATE_BUSY');
}

/** Whether recording `sessionId` adds a resolver; refuses when the update holds the most it can. */
function addsResolver(journal: BranchUpdateJournal, sessionId: string): boolean {
  if (currentResolver(journal)?.sessionId === sessionId) {
    return false;
  }

  if (journal.resolvers.length >= BRANCH_UPDATE_MAX_RESOLVERS) {
    throw branchUpdateError(
      'BRANCH_UPDATE_INVALID',
      'This update has recorded the most resolver Sessions it can.',
      { reason: 'resolver-limit' },
    );
  }

  return true;
}

export interface ResolverAgentInput {
  readonly operationId: string;
  readonly sessionId: string;
  /** The Turn being admitted (the resolver record keeps the latest). */
  readonly turnId: string;
  readonly provider: string;
  readonly model?: string;
}

/**
 * Records the agent (provider and model) a Turn of the current resolver Session runs with, and that
 * Turn as the resolver's latest (the UI reads why the agent stopped from its outcome), when the
 * Turn runs (owner decision §8 Q0): never read back from the Session's configuration later. Runs
 * inside the caller's control-lock section: the execution admission of the resolver's Turn records
 * its agent in the same section that publishes the claim (`admitWorkspaceExecution`
 * `beforePublish`), so an admitted Turn's agent is never lost.
 */
export async function recordBranchUpdateResolverAgentInLock(
  engine: SpecFlowEngine,
  input: ResolverAgentInput,
): Promise<void> {
  if (
    input.provider.length === 0 ||
    input.provider.length > 128 ||
    input.turnId.length === 0 ||
    input.turnId.length > 256 ||
    (input.model !== undefined && (input.model.length === 0 || input.model.length > 256))
  ) {
    throw branchUpdateError(
      'BRANCH_UPDATE_INVALID',
      'A Turn and a provider (and a model) are required.',
    );
  }

  await transitionBranchUpdateJournalInLock(
    engine.context,
    input.operationId,
    ['conflicts'],
    'conflicts',
    (current) => {
      const resolver = currentResolver(current);
      if (resolver?.sessionId !== input.sessionId) {
        throw branchUpdateError(
          'BRANCH_UPDATE_STATE_INVALID',
          'The Session is not the resolver of this branch update.',
        );
      }

      const agent = {
        provider: input.provider,
        ...(input.model !== undefined ? { model: input.model } : {}),
      };
      const known = resolver.agents.some(
        (recorded) => recorded.provider === agent.provider && recorded.model === agent.model,
      );
      if (!known && resolver.agents.length >= BRANCH_UPDATE_MAX_RESOLVER_AGENTS) {
        throw branchUpdateError(
          'BRANCH_UPDATE_INVALID',
          'This resolver Session has recorded the most agents it can.',
        );
      }

      return {
        resolvers: [
          ...current.resolvers.slice(0, -1),
          {
            ...resolver,
            agents: known ? resolver.agents : [...resolver.agents, agent],
            turnId: input.turnId,
          },
        ],
      };
    },
    nowIso(),
  ).catch(movedToRefusal);
}

/**
 * The agent Turn that holds the checkout of the open update `operationId` now (its execution claim:
 * the invocation and the Session), or `undefined` once no claim holds it. Stop agent & abort reads
 * it before the stop and as the positive evidence that the Turn's claim was released.
 */
export async function readBranchUpdateTurn(
  engine: SpecFlowEngine,
  input: { readonly specId: string; readonly operationId: string },
): Promise<Extract<ClaimHolder, { kind: 'external' }> | undefined> {
  const journal = await openJournal(engine, input.specId, input.operationId);

  return turnHolder(engine, journal.plan.workspaceId);
}

export function movedToRefusal(error: unknown): never {
  if (error instanceof BranchUpdateMovedError) {
    throw branchUpdateError(
      'BRANCH_UPDATE_STATE_INVALID',
      `The branch update is ${error.current.stage}, not waiting for its conflicts.`,
      { stage: error.current.stage },
    );
  }

  throw error;
}
