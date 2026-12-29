import type { SavedAnswersPort, SpecFlowEngine } from '../../../application';
import { PROJECT_STATE_RELATIVE_PATH } from '../../../project/home/home';
import { readWorkspaceRegistry } from '../../../project/workspace/registry/registry';
import { unfinishedGitOperationOf } from '../../../specs/coordination/git-operation';
import {
  readExecutionClaimOn,
  specificationWriteScope,
} from '../../../specs/coordination/resources';
import { UNREADABLE_ATTEMPT_ADVICE } from '../../../specs/documents/attempt-commit-hold';
import { specificationAttemptCommitWait } from '../../attempt-commit-admission';
import { WorkflowError } from '../../errors';
import type { AnswerWait, ResultAnswer } from '../../state/result-answer';
import {
  AGENT_ATTEMPT_JOURNAL_KIND,
  type AgentAttemptJournal,
  type SavedOwnerAnswer,
} from '../journal/model';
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

  return {
    ...facts,
    state: 'saved',
    ...(waitsFor !== undefined ? { waitsFor } : answer.reason ? { reason: answer.reason } : {}),
  };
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

/**
 * The reason of an applied answer whose commit the queue of automatic commits has: it holds nothing, and
 * nobody is told, unless Git keeps refusing it.
 */
export const COMMIT_QUEUED = 'COMMIT_QUEUED';

/**
 * The applied answers of a Specification whose commit failed, also when it was tried again, or left files
 * of them out: what they wrote waits for a later try, or for a commit of the owner.
 */
export const answersToCommit = (
  journals: readonly AgentAttemptJournal[],
  specId: string,
): readonly JournalWithAnswer[] =>
  openAnswersOf(journals).filter(
    ({ subject, confirmation }) =>
      subject.specId === specId &&
      isLeftToCommit(confirmation.answer) &&
      confirmation.answer.reason?.code !== COMMIT_QUEUED,
  );

/** Applied, and why it has no commit yet is known: the start of an agent judges the files themselves. */
const isLeftToCommit = ({ state, reason }: SavedOwnerAnswer): boolean =>
  state === 'applied' && reason !== undefined;

/** The place of a new answer: after every one that is still kept. */
export const nextAnswerOrder = ({ journals }: AgentAttemptJournalListing): number =>
  Math.max(0, ...journals.map((journal) => journal.confirmation?.answer?.order ?? 0)) + 1;

/** At most this many records are named in one refusal. */
const NAMED_RECORDS = 3;

/**
 * `WORKFLOW_STATE_CORRUPT` when the records of the attempts do not all read: whether one of them holds
 * an answer is unknown. It names them and what the owner can do.
 */
export function assertAnswersReadable(
  { unreadable, truncated }: AgentAttemptJournalListing,
  outcome: string,
): void {
  const { listingMaxFiles, relativeDir } = AGENT_ATTEMPT_JOURNAL_KIND;
  if (unreadable.length > 0) {
    const more = unreadable.length - NAMED_RECORDS;
    const files = unreadable.slice(0, NAMED_RECORDS).map((attemptId) => `${attemptId}.json`);

    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `${outcome}: SpecFlow cannot read ${files.join(', ')}${more > 0 ? ` and ${String(more)} more` : ''} ` +
        `in ${PROJECT_STATE_RELATIVE_PATH}/${relativeDir}, where an answer of yours may be saved. ` +
        UNREADABLE_ATTEMPT_ADVICE,
    );
  }

  if (truncated) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `${outcome}: more than ${String(listingMaxFiles)} agent attempts are not finished or not ` +
        'committed, so SpecFlow cannot read every saved answer. Finish or commit some, then try again.',
    );
  }
}

/**
 * Refuses (`WORKFLOW_ANSWER_SAVED`) while the checkout has a saved answer that nothing keeps from being
 * applied: no agent starts before it. Journals that cannot be read may hold one, so they refuse too. One
 * that was applied and whose commit Git refuses holds nobody here: the start judges the uncommitted
 * files itself (`WORKFLOW_OWNER_STATE_UNCOMMITTED`).
 */
export async function assertAnswersApplied(
  {
    journal,
    answerWait,
  }: { readonly journal: AgentAttemptJournalStore; readonly answerWait: AnswerWaitReader },
  workspaceId: string,
): Promise<void> {
  const listing = await journal.listActive();
  assertAnswersReadable(listing, 'No agent was started');

  for (const answered of openAnswersOf(listing.journals, workspaceId)) {
    if (
      !isLeftToCommit(answered.confirmation.answer) &&
      (await answerWait(answerPlaceOf(answered))) === undefined
    ) {
      const { decision, reason } = answered.confirmation.answer;

      throw new WorkflowError(
        'WORKFLOW_ANSWER_SAVED',
        `No agent was started: your ${decision === 'confirm' ? 'Confirm' : 'Reject'} of the result of ` +
          `${namedResult(answered)} is saved and has to be applied first. ` +
          `${reason ? `The last try was refused: ${reason.message} ` : ''}Try again, or withdraw it.`,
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
