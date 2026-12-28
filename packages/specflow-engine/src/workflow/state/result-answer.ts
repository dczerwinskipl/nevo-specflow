/**
 * The owner's answer to an agent's result that waits for them, while it is not applied (ADR 0049), as
 * every reader sees it: the projection, the attention, automation, the Runtime and the CLI. It is read
 * from the journal of the attempt it decides (`resultAnswerOf`), never derived a second time.
 */

/**
 * What a saved answer waits for:
 *
 * - `agent-turn`: an agent works in the checkout; `agent-turn-unknown`: its Turn ended without a known
 *   outcome;
 * - `git-operation`: the checkout is in the middle of a merge, rebase, cherry-pick or revert;
 * - `attempt-commit`: the commit of a finished attempt of the Specification has not run or failed.
 */
export const ANSWER_WAITS = [
  'agent-turn',
  'agent-turn-unknown',
  'git-operation',
  'attempt-commit',
] as const;
export type AnswerWait = (typeof ANSWER_WAITS)[number];

interface AnswerFacts {
  readonly decision: 'confirm' | 'reject';
  /** The request that gave the answer; its withdrawal names it. */
  readonly requestId: string;
  readonly savedAt: string;
  /** A Reject: what the owner wrote. */
  readonly feedback?: string;
}

/** What refused to apply an answer. */
interface AnswerRefusal {
  readonly code: string;
  readonly message: string;
}

export type ResultAnswer =
  /**
   * Waits to be applied. Without `waitsFor` it is applied next; `reason`: what refused it when it was
   * tried last, for example a document of its Task that is not committed yet.
   */
  | (AnswerFacts & {
      readonly state: 'saved';
      readonly waitsFor?: AnswerWait;
      readonly reason?: AnswerRefusal;
    })
  /** It could not be applied: the result waits for the owner again. */
  | (AnswerFacts & { readonly state: 'needs-review'; readonly reason: AnswerRefusal });

export type SavedAnswer = Extract<ResultAnswer, { readonly state: 'saved' }>;
