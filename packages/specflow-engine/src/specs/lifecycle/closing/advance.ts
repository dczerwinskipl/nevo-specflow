import { isDeepStrictEqual } from 'node:util';

import type { SpecFlowEngine } from '../../../application';
import { GitCapabilityError } from '../../../git/errors';
import { requireQuietCheckoutBeforeClose } from '../checkout-quiescence';
import type { CloseFilesChoice } from '../cleanup/model';
import { cleanUpClosedWorktree, type FinishedClose } from '../cleanup/resume';
import {
  publishCheckpointUnderLock,
  publishCloseCheckpoint,
  withdrawClose,
} from '../close/checkpoint';
import { readCloseJournal } from '../journal/store';
import {
  CloseOperationError,
  explainedRefusal,
  isCleanupPending,
  isCloseEffective,
  type CloseJournal,
} from '../model';
import { finishCancel, startCancel } from './cancel';
import { lookAtMerge, lookAtRequest } from './look';
import { openRequest, prepareFirst, pushPrepared } from './propose';
import { bringToMainFolder } from './level';
import { mainFolderOf } from './main-folder';
import { closingRepository } from './repository';
import { JournalMovedError, wait, waitFor, type ClosingWorld, type Step } from './step';

/** What {@link advanceClosing} came to. */
export type ClosingAdvance =
  | {
      /** `cancelled`: `journal` was its last one and is deleted. */
      readonly status: 'in-progress' | 'cancelled';
      readonly journal: CloseJournal;
    }
  /** Everything is done, or everything but the removal of the worktree. */
  | FinishedClose;

/** A closing gets to its next wait in fewer moves: more are two answers that contradict each other. */
const MOVES_MAX = 20;

/**
 * Takes a Close through a change request as far as it can go now and never waits for the host or a
 * person. Every stage is written before its outside call, and a call without an answer is followed by a
 * look, so it can stop anywhere and be called again, also by two processes at once.
 */
export async function advance(world: ClosingWorld, start: CloseJournal): Promise<Step> {
  let journal = start;
  for (let moves = 0; moves < MOVES_MAX; moves += 1) {
    const step = await stepFrom(world, journal);
    if (step.then !== 'go-on') {
      return step;
    }

    journal = step.journal;
  }

  return wait(journal);
}

async function stepFrom(world: ClosingWorld, journal: CloseJournal): Promise<Step> {
  const { standing } = journal.request!;
  if (standing?.retryAt !== undefined && world.now() < Date.parse(standing.retryAt)) {
    return wait(journal);
  }

  try {
    switch (journal.stage) {
      case 'merge-initiated':
        return await lookAtMerge(world, journal);
      case 'cancel-initiated':
        return await finishCancel(world, journal);
      case 'merge-confirmed':
      case 'main-level-initiated':
        return await bringToMainFolder(world, journal);
      case 'binding-rebound':
      case 'disposal-initiated':
      case 'completed':
        // Only the worktree is left, whose removal has a way of its own.
        return wait(journal);
      case 'reserved':
        return await prepareFirst(world, journal);
      case 'archive-prepared':
        return await pushPrepared(world, journal);
      case 'request-initiated':
        return await openRequest(world, journal);
      default:
        return await lookAtRequest(world, journal);
    }
  } catch (error) {
    if (
      error instanceof GitCapabilityError &&
      (error.code === 'GIT_OPERATION_FAILED' || error.code === 'GIT_UNAVAILABLE')
    ) {
      return waitFor(world, journal, { kind: 'git-failed' });
    }

    throw error;
  }
}

export interface AdvanceOptions {
  readonly files?: CloseFilesChoice;
  /** The person who asks for it now, with the right to close; absent for the background. */
  readonly startedBy?: string;
  /**
   * Stops before the worktree is removed, for a host that has to let go of it first; the same call
   * without it goes on.
   */
  readonly beforeRemoval?: boolean;
}

/** {@link advance} for the closing with this operation ID. */
export async function advanceClosing(
  engine: SpecFlowEngine,
  operationId: string,
  { files, startedBy, beforeRemoval = false }: AdvanceOptions = {},
): Promise<ClosingAdvance> {
  const recorded = await readCloseJournal(engine.context, operationId);
  if (recorded?.request !== undefined && isDoneButForWorktree(recorded)) {
    return finish(recorded);
  }

  const advanced = await withClosingOf(engine, operationId, startedBy, async (world, found) => {
    let journal = found;
    if (journal.stage === 'reserved') {
      await requireQuietOrWithdraw(engine, world, journal);
    }

    if (
      startedBy !== undefined &&
      startedBy !== journal.request!.startedBy &&
      !isCloseEffective(journal.stage)
    ) {
      journal = await world.journal.publish(journal, {
        ...journal,
        request: { ...journal.request!, startedBy },
      });
    }

    return advance(world, journal);
  });

  return isDoneButForWorktree(advanced.journal) ? finish(advanced.journal) : advanced;

  async function finish(journal: CloseJournal): Promise<ClosingAdvance> {
    return beforeRemoval && journal.stage !== 'completed'
      ? { status: 'in-progress', journal }
      : cleanUpClosedWorktree(engine, operationId, files);
  }
}

const isDoneButForWorktree = ({ stage }: CloseJournal): boolean =>
  stage === 'completed' || isCleanupPending(stage);

/**
 * Cancels it for the person `by`; `in-progress`: the host has not confirmed it yet, or the archive was
 * merged after all and {@link advanceClosing} goes on.
 */
export async function cancelClosing(
  engine: SpecFlowEngine,
  operationId: string,
  by: string,
): Promise<ClosingAdvance> {
  const cancelled = await withClosingOf(engine, operationId, by, async (world, journal) => {
    const step = await startCancel(world, journal, by);

    return step.then === 'go-on' ? advance(world, step.journal) : step;
  });
  const { status, journal } = cancelled;
  if (
    status === 'in-progress' &&
    journal.stage !== 'cancel-initiated' &&
    !isCloseEffective(journal.stage)
  ) {
    throw new CloseOperationError(
      'CLOSE_CONFLICT',
      'Other calls moved the Close on, and it was not cancelled.',
    );
  }

  return cancelled;
}

/** An agent can have started since the admission asked. Nothing was sent, so the closing goes. */
async function requireQuietOrWithdraw(
  engine: SpecFlowEngine,
  world: ClosingWorld,
  journal: CloseJournal,
): Promise<void> {
  try {
    await requireQuietCheckoutBeforeClose(engine, journal);
  } catch (error) {
    await world.journal.withdraw(journal);

    throw error;
  }
}

/** How often a call starts again after another one moved the journal in between. */
const TRIES = 3;

async function withClosingOf(
  engine: SpecFlowEngine,
  operationId: string,
  askedBy: string | undefined,
  run: (world: ClosingWorld, journal: CloseJournal) => Promise<Step>,
): Promise<ClosingAdvance> {
  let last: CloseJournal | undefined;
  for (let tries = 0; tries < TRIES; tries += 1) {
    const journal = await readCloseJournal(engine.context, operationId);
    if (journal === undefined && last !== undefined) {
      return { status: 'cancelled', journal: last };
    }

    if (journal?.request === undefined || journal.plan.gitOff) {
      throw explainedRefusal(
        'CLOSE_CONFLICT',
        'There is no Close through a pull request with this operation ID.',
      );
    }

    last = journal;
    try {
      const step = await run(worldOf(engine, journal, askedBy), journal);

      return {
        status: step.then === 'cancelled' ? 'cancelled' : 'in-progress',
        journal: step.journal,
      };
    } catch (error) {
      if (!(error instanceof JournalMovedError)) {
        throw error;
      }
    }
  }

  return { status: 'in-progress', journal: last! };
}

const CHECKPOINT = {
  onConflict: 'Another call moved the Close on.',
  onReadbackFailure: 'The Close could not be stored.',
};

function worldOf(
  engine: SpecFlowEngine,
  { plan, request }: CloseJournal,
  askedBy: string | undefined,
): ClosingWorld {
  if (engine.closing === undefined || plan.gitOff) {
    throw explainedRefusal(
      'CLOSE_UNAVAILABLE',
      'This program cannot ask the Git host. Close the Specification from the SpecFlow UI.',
    );
  }

  return {
    port: engine.closing,
    repository: closingRepository(engine, plan, request!),
    mainFolder: mainFolderOf(engine, plan),
    journal: {
      publish: (expected, next) =>
        orMoved(publishCloseCheckpoint(engine, expected, next, CHECKPOINT)),
      publishUnderLock: (expected, next) =>
        orMoved(publishCheckpointUnderLock(engine, expected, next, CHECKPOINT)),
      withdraw: (expected) => orMoved(withdrawClose(engine, expected)),
      confirm: async (expected) => {
        const { operationId } = expected.plan;
        if (!isDeepStrictEqual(await readCloseJournal(engine.context, operationId), expected)) {
          throw new JournalMovedError();
        }
      },
    },
    now: Date.now,
    ...(askedBy !== undefined ? { askedAt: Date.now() } : {}),
  };
}

async function orMoved<T>(change: Promise<T>): Promise<T> {
  try {
    return await change;
  } catch (error) {
    if (error instanceof CloseOperationError && error.code === 'CLOSE_CONFLICT') {
      throw new JournalMovedError(error.message, { cause: error });
    }

    throw error;
  }
}
