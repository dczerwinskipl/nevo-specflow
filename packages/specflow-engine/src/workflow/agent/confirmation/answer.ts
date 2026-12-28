import type { SavedAnswersPort, SpecFlowEngine } from '../../../application';
import { readWorkspaceRegistry } from '../../../project/workspace/registry/registry';
import { unfinishedGitOperationOf } from '../../../specs/coordination/git-operation';
import {
  readExecutionClaimOn,
  specificationWriteScope,
} from '../../../specs/coordination/resources';
import {
  specificationAttemptCommitWait,
  unreadableAttemptJournals,
} from '../../attempt-commit-admission';
import { WorkflowError } from '../../errors';
import type { AnswerWait, ResultAnswer } from '../../state/result-answer';
import type { AgentAttemptJournal, SavedOwnerAnswer } from '../journal/model';
import {
  filesystemAgentAttemptJournal,
  type AgentAttemptJournalListing,
  type AgentAttemptJournalStore,
} from '../journal/store';

/**
 * The owner's saved answers to agents' results (ADR 0049): what they are, what they wait for and the
 * refusal of a Turn that would start before them. Each lives in the journal of the attempt it decides;
 * `confirmation.ts` saves one, `saved-answers.ts` applies and withdraws them.
 */

/** Where an answer is: the Specification it is about and the checkout its attempt worked in. */
export interface AnswerPlace {
  readonly specId: string;
  readonly workspaceId: string;
}

export const answerPlaceOf = (
  journal: Pick<AgentAttemptJournal, 'subject' | 'workspaceId'>,
): AnswerPlace => ({ specId: journal.subject.specId, workspaceId: journal.workspaceId });

/** What keeps the answers of a place from being applied now; `undefined`: nothing. Lock-free. */
export type AnswerWaitReader = (place: AnswerPlace) => Promise<AnswerWait | undefined>;

export function engineAnswerWait(engine: SpecFlowEngine): AnswerWaitReader {
  return async ({ specId, workspaceId }) => {
    const claim = await readExecutionClaimOn(
      engine.context,
      await specificationWriteScope(engine.context, specId),
    );
    if (claim) {
      return claim.phase === 'unknown' ? 'agent-turn-unknown' : 'agent-turn';
    }

    const workspace = (await readWorkspaceRegistry(engine.context)).workspaces.find(
      (entry) => entry.workspaceId === workspaceId,
    );
    if (workspace && (await unfinishedGitOperationOf(engine.context, workspace))) {
      return 'git-operation';
    }

    return (await specificationAttemptCommitWait(engine, specId)) && 'attempt-commit';
  };
}

/** The answer as the readers see it; `undefined` when the journal holds none, or it was applied. */
export async function resultAnswerOf(
  journal: AgentAttemptJournal,
  waitOf: AnswerWaitReader,
): Promise<ResultAnswer | undefined> {
  const answer = journal.confirmation?.answer;
  if (answer === undefined || answer.state === 'applied') {
    return undefined;
  }

  const facts = {
    decision: answer.decision,
    requestId: answer.requestId,
    savedAt: answer.savedAt,
    ...(answer.feedback !== undefined ? { feedback: answer.feedback } : {}),
  };
  if (answer.state === 'needs-review') {
    return { ...facts, state: 'needs-review', reason: answer.reason! };
  }

  const waitsFor = await waitOf(answerPlaceOf(journal));

  return { ...facts, state: 'saved', ...(waitsFor !== undefined ? { waitsFor } : {}) };
}

export type JournalWithAnswer = AgentAttemptJournal & {
  readonly confirmation: { readonly answer: SavedOwnerAnswer };
};

/** The answers still to be applied, or whose commit is still to be made, in their order. */
export function openAnswersOf(
  journals: readonly AgentAttemptJournal[],
  workspaceId?: string,
): readonly JournalWithAnswer[] {
  return journals
    .filter((journal): journal is JournalWithAnswer => {
      const state = journal.confirmation?.answer?.state;

      return (
        (state === 'saved' || state === 'applied') &&
        (workspaceId === undefined || journal.workspaceId === workspaceId)
      );
    })
    .sort((left, right) => left.confirmation.answer.order - right.confirmation.answer.order);
}

/** The place of a new answer: after every one that is still kept. */
export const nextAnswerOrder = ({ journals }: AgentAttemptJournalListing): number =>
  Math.max(0, ...journals.map((journal) => journal.confirmation?.answer?.order ?? 0)) + 1;

/**
 * Refuses (`WORKFLOW_ANSWER_SAVED`) while the checkout has a saved answer that nothing keeps from being
 * applied: no agent starts before it. Journals that cannot be read may hold one, so they refuse too.
 */
export async function assertAnswersApplied(
  {
    journal,
    answerWait,
  }: { readonly journal: AgentAttemptJournalStore; readonly answerWait: AnswerWaitReader },
  workspaceId: string,
): Promise<void> {
  const listing = await journal.listActive();
  if (listing.unreadable.length > 0 || listing.truncated) {
    throw unreadableAttemptJournals();
  }

  for (const answered of openAnswersOf(listing.journals, workspaceId)) {
    if ((await answerWait(answerPlaceOf(answered))) === undefined) {
      const { decision } = answered.confirmation.answer;

      throw new WorkflowError(
        'WORKFLOW_ANSWER_SAVED',
        `No agent was started: your ${decision === 'confirm' ? 'Confirm' : 'Reject'} of the result of ` +
          `${namedResult(answered)} is saved and has to be applied first. Try again, or withdraw it.`,
      );
    }
  }
}

/** The result as a message names it: `review#1 of Task api`. */
export const namedResult = ({
  step,
  attempt,
  subject,
}: Pick<AgentAttemptJournal, 'step' | 'attempt' | 'subject'>): string =>
  `${step}#${String(attempt)}${subject.kind === 'task' ? ` of Task ${subject.taskId}` : ''}`;

/** The saved answers of an opened Engine (`SpecFlowEngine.savedAnswers`). */
export function engineSavedAnswers(engine: SpecFlowEngine): SavedAnswersPort {
  const journal = filesystemAgentAttemptJournal(engine.context);
  const answerWait = engineAnswerWait(engine);

  return {
    assertApplied: (workspaceId) => assertAnswersApplied({ journal, answerWait }, workspaceId),
    read: async (attemptId) => {
      const found = await journal.read(attemptId);

      return found && resultAnswerOf(found, answerWait);
    },
  };
}
