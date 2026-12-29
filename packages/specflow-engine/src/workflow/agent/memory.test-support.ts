import { AsyncLocalStorage } from 'node:async_hooks';
import { isDeepStrictEqual } from 'node:util';

import type { WorkspaceExecutionReceipt } from '../../execution/model';
import type { OwnedExecutionClaim } from '../../specs/durable';
import type { LedgerEntry } from '../../specs/durable/ledger/model';
import type { ExecutionCatalogue } from '../definitions/catalogue';
import { SpecificationBusyError } from '../errors';
import { memoryDependencies } from '../operations/operations.test-support';
import type {
  OwnerChangeEvent,
  PostActionResult,
  StepFinishedEvent,
} from '../operations/post-actions';
import type { UnfinishedGitOperation } from '../../version-control/git/unfinished-operation';
import type { WorkflowStore } from '../state/store';
import type { AttributionFacts } from './boundary/attribution';
import type { AgentContextSource } from './context/gather';
import { attemptCommitOf, refusedFindingsOf } from './context/attempt-commits';
import type { PriorAttemptCommit, RefusedFindings } from '../operations/prior-work';
import type { AgentAttemptDependencies } from './dependencies';
import { resultAnswerOf, type AnswerWaitReader } from './confirmation/answer';
import type { FinalizeBoundary } from './finalize/finalize';
import { memoryAgentAttemptJournal } from './journal/memory.test-support';
import { specificationWaitOf } from '../attempt-commit-admission';
import { attemptCommitHoldsOf } from './finalize/attempt-commit/holds';
import { agentPostActionRunId } from './journal/model';

/** One execution claim of the fake claim journal. */
export interface FakeClaim {
  phase: 'admitted' | 'dispatched' | 'unknown' | 'settled';
  receipt?: WorkspaceExecutionReceipt;
}

/**
 * The agent attempt operations over in-memory state, with fakes a test steers and observes:
 *
 * - `serialize` is the control lock: `held` while a section runs, `sections` counts them, and a
 *   nested section throws (the lock is not re-entrant);
 * - `claims` are the execution claims by invocation id; `settleClaim` requires the lock and settles
 *   one like the Engine (idempotent receipt, never an undispatched claim);
 * - `claimDispatched: false` refuses the `turn` admission (the Turn ended);
 * - `events` logs, in order, every section, store change, journal write, settlement and post action;
 * - `fault` names a finalize boundary that throws (a simulated crash); `refuseStore` refuses the
 *   next finalize store change.
 */
export function memoryAgentDependencies(catalogue: ExecutionCatalogue, attemptId: string) {
  const workflow = memoryDependencies(catalogue);
  const journal = memoryAgentAttemptJournal();
  const admitted: (OwnedExecutionClaim | undefined)[] = [];
  const events: string[] = [];
  const claims = new Map<string, FakeClaim>();
  const state = {
    claimDispatched: true,
    held: false,
    sections: 0,
    fault: undefined as FinalizeBoundary | undefined,
    /** Document changes of the Turn still being written (`openWrites`). */
    openWrites: [] as string[],
    /** Refuses the next finalize store change (its commit admission, for example). */
    refuseStore: undefined as Error | undefined,
    dirtyPaths: [{ path: 'src/a.ts', sha256: 'b'.repeat(64) }] as {
      path: string;
      sha256: string;
    }[],
    /** What the attribution checks read; `undefined` is Git off (nothing is checked). */
    attribution: undefined as AttributionFacts | undefined,
    /** The agent Turn that holds the checkout: it refuses the owner's writes. */
    agentTurn: undefined as 'agent-turn' | 'agent-turn-unknown' | undefined,
    /** The Git operation the checkout is in the middle of. */
    gitOperation: undefined as UnfinishedGitOperation | undefined,
    /** The paths whose change Git reports as whitespace or line endings only (`whitespaceOnly`). */
    whitespaceOnly: [] as string[],
    /** The operation of each post action run (`agentPostActionRunId`), in order. */
    postActionRuns: [] as string[],
    postActionResults: [{ action: 'attempt-commit', status: 'completed' }] as PostActionResult[],
    /** The uncommitted-changes ledger entries of the Specification (`ledger`). */
    ledger: [] as LedgerEntry[],
    /** The owner's post actions the agent operations ran (after a Confirm), in order. */
    ownerPostActions: [] as StepFinishedEvent[],
    /** The content hash of every registered document file the agent context reads (`context`). */
    documentSha: 'c'.repeat(64),
    /** How many times the agent context was read (`context.documents`). */
    contextReads: 0,
    /** The attempt ids of each `attemptCommits` batch, in order. */
    attemptCommitBatches: [] as string[][],
    /** Git on for the attempt-commit admission (`holds.attemptCommit`). */
    gitEnabled: true,
    /** The owner's changes committed by `afterOwnerChange` (Reject, Return, a new agent start). */
    ownerChanges: [] as OwnerChangeEvent[],
    /** The owner's execution state still uncommitted (`ownerWorkflowState`). */
    ownerWorkflowState: [] as string[],
    /**
     * What a new attempt's start commits (`ownerStartCommit`); absent: all of `ownerWorkflowState`,
     * as one owner operation.
     */
    ownerStartCommit: undefined as
      { operationIds: readonly string[]; paths: readonly string[] } | undefined,
  };
  /** The agent context: one overview, no document types; every document file hashes `documentSha`. */
  const context: AgentContextSource = {
    documents: () => {
      state.contextReads += 1;

      return Promise.resolve([
        {
          id: 'overview',
          type: 'overview',
          title: 'Overview',
          path: 'specs/feature/overview.md',
          revision: 'r1',
          templateOnly: false,
        },
      ]);
    },
    catalogue: () => Promise.resolve({ documentTypes: [] }),
    documentFile: (_scope, documentId) =>
      Promise.resolve({ path: `${documentId}.md`, bytes: 10, sha256: state.documentSha }),
    checkoutFile: () => Promise.resolve(undefined),
    singleFile: () => Promise.resolve(undefined),
    singleFileText: () => Promise.resolve(undefined),
    committedText: () => Promise.resolve(undefined),
    committedInstructions: () => Promise.resolve(undefined),
    // The commits of attempts as their memory journals record them.
    attemptCommits: async (_specId, attemptIds) => {
      state.attemptCommitBatches.push([...attemptIds]);
      const commits = new Map<string, PriorAttemptCommit>();
      for (const attemptId of attemptIds) {
        const recorded = await journal.read(attemptId);
        commits.set(
          attemptId,
          recorded ? attemptCommitOf(recorded, undefined) : { state: 'unknown' },
        );
      }

      return commits;
    },
    refusedFindings: async (_specId, attemptIds) => {
      const found = new Map<string, RefusedFindings>();
      for (const attemptId of attemptIds) {
        const recorded = await journal.read(attemptId);
        const refused = recorded ? refusedFindingsOf(recorded) : undefined;
        if (refused) {
          found.set(attemptId, refused);
        }
      }

      return found;
    },
  };
  const serialize = workflow.serialize;
  /** Set within a section: only its own work is refused another one, other work waits for its turn. */
  const section = new AsyncLocalStorage<true>();
  const lockedWorkflow = {
    ...workflow,
    holds: {
      ...workflow.holds,
      // Git on unless a test turns it off: the attempt commits as the memory journal records them.
      async attemptCommit(specId: string) {
        if (!state.gitEnabled) {
          return undefined;
        }

        // The Specification's checkout is the one its attempts worked in.
        const listing = await journal.listActive();
        const workspaceId =
          listing.journals.find((entry) => entry.subject.specId === specId)?.workspaceId ?? '';

        return specificationWaitOf(attemptCommitHoldsOf(listing, workspaceId, []), specId);
      },
    },
    postActions: {
      afterStepFinished(event: StepFinishedEvent): Promise<readonly PostActionResult[]> {
        events.push(state.held ? 'owner-post-action-in-lock' : 'owner-post-action');
        state.ownerPostActions.push(event);

        return Promise.resolve([{ action: 'commit-execution-state', status: 'completed' }]);
      },
      afterOwnerChange(event: OwnerChangeEvent): Promise<readonly PostActionResult[]> {
        events.push(state.held ? 'owner-commit-in-lock' : 'owner-commit');
        state.ownerChanges.push(event);

        return Promise.resolve([{ action: 'commit-execution-state', status: 'completed' }]);
      },
    },
    serialize: <T>(operation: () => Promise<T>): Promise<T> => {
      if (section.getStore()) {
        return Promise.reject(new Error('The control lock is not re-entrant.'));
      }

      return serialize(async () => {
        state.held = true;
        state.sections += 1;
        events.push('lock');
        try {
          return await section.run(true, operation);
        } finally {
          state.held = false;
          events.push('unlock');
        }
      });
    },
  };
  const loggedJournal = {
    ...journal,
    async publish(record: Parameters<typeof journal.publish>[0]) {
      events.push('journal');
      await journal.publish(record);
    },
    async settle(id: string) {
      events.push('journal-settled');
      await journal.settle(id);
    },
  };
  const finalizeStore: WorkflowStore = {
    ...workflow.store,
    async apply(specId, change) {
      if (!state.held) {
        throw new Error('A store change outside the lock section.');
      }

      const refusal = state.refuseStore;
      if (refusal) {
        state.refuseStore = undefined;

        throw refusal;
      }

      events.push('store');

      return workflow.store.apply(specId, change);
    },
  };
  const answerWait: AnswerWaitReader = async ({ specId }) =>
    state.agentTurn ??
    (state.gitOperation
      ? 'git-operation'
      : (await lockedWorkflow.holds.attemptCommit(specId)) && 'attempt-commit');
  const dependencies: AgentAttemptDependencies = {
    workflow: {
      ...lockedWorkflow,
      holds: {
        ...lockedWorkflow.holds,
        async resultAnswer(id) {
          const recorded = await journal.read(id);

          return recorded && resultAnswerOf(recorded, answerWait);
        },
      },
    },
    journal: loggedJournal,
    context,
    admission: (owned) => ({
      admitWrite() {
        admitted.push(owned);
        if (owned === undefined && state.agentTurn) {
          return Promise.reject(
            new SpecificationBusyError('An agent works in the checkout.', {
              cause: state.agentTurn,
              sessionId: 'session-b',
            }),
          );
        }

        if (owned?.form === 'turn' && !state.claimDispatched) {
          return Promise.reject(
            new SpecificationBusyError('An agent Turn ended.', {
              cause: 'agent-turn-unknown',
              sessionId: 'session-a',
            }),
          );
        }

        return Promise.resolve();
      },
    }),
    attributedStore: () => workflow.store,
    newId: () => attemptId,
    boundary: {
      facts: () => Promise.resolve(state.attribution),
      unfinishedGitOperation: () => Promise.resolve(state.gitOperation),
      whitespaceOnly: (_workspaceId, paths) =>
        Promise.resolve(paths.filter((path) => state.whitespaceOnly.includes(path))),
    },
    answerWait,
    finishDocuments: {
      completeOpen: () => Promise.reject(new Error('This test hands no document over.')),
      plan: () => Promise.reject(new Error('This test hands no document over.')),
      write: () => Promise.reject(new Error('This test hands no document over.')),
    },
    ledger: () => Promise.resolve([...state.ledger]),
    specification: () => Promise.resolve(undefined),
    ownerWorkflowState: () => Promise.resolve([...state.ownerWorkflowState]),
    ownerStartCommit: () =>
      Promise.resolve(
        state.ownerStartCommit ?? {
          operationIds: state.ownerWorkflowState.length > 0 ? ['owner-operation'] : [],
          paths: [...state.ownerWorkflowState],
        },
      ),
    finalize: {
      store: () => finalizeStore,
      settleClaim(intent, receipt) {
        if (!state.held) {
          return Promise.reject(new Error('The lock-held settlement runs without the lock.'));
        }

        const claim = claims.get(intent.operationId);
        if (!claim || claim.phase === 'admitted') {
          return Promise.reject(new Error('No dispatched claim to settle.'));
        }

        if (claim.phase === 'settled' && !isDeepStrictEqual(claim.receipt, receipt)) {
          return Promise.reject(new Error('Settled execution receipt cannot change.'));
        }

        events.push('settle');
        claim.phase = 'settled';
        claim.receipt = receipt;

        return Promise.resolve();
      },
      claim(invocationId) {
        const claim = claims.get(invocationId);

        return Promise.resolve(
          claim && {
            phase: claim.phase,
            workspace: { workspaceId: '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01', root: '/work' },
            ...(claim.receipt
              ? { settlement: { kind: 'native-result', receipt: claim.receipt } }
              : {}),
          },
        );
      },
      openWrites: () => Promise.resolve([...state.openWrites]),
      dirtySet: () => Promise.resolve({ paths: state.dirtyPaths, truncated: false }),
      postActions: {
        run(_journal, action) {
          events.push(state.held ? 'post-action-in-lock' : 'post-action');
          state.postActionRuns.push(agentPostActionRunId(action));

          return Promise.resolve(state.postActionResults);
        },
      },
      faults(boundary) {
        if (state.fault === boundary) {
          state.fault = undefined;

          throw new Error(`Crash at ${boundary}.`);
        }
      },
    },
  };

  return { dependencies, workflow, journal, admitted, events, claims, state };
}
