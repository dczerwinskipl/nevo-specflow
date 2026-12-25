import type { AgentNoteRecommendation } from '@nevo/specflow-contracts/documents';

import { WorkflowError } from '../errors';

/** What a request recommends: the decision itself, and the checkpoint to return to for it. */
export interface RequestRecommendation {
  readonly recommendation?: AgentNoteRecommendation;
  readonly recommendedReturn?: string;
}

function invalid(message: string): never {
  throw new WorkflowError('WORKFLOW_INPUT_INVALID', message);
}

/**
 * What a decision request recommends, as stored. An agent always says what it would decide and why, or
 * that it recommends nothing: the owner can then accept it as it is. The owner recommends nothing in
 * their own request; they decide it instead.
 */
export function normalizedRecommendation(
  { recommendation, recommendedReturn }: RequestRecommendation,
  owner: boolean,
): RequestRecommendation {
  if (owner) {
    if (recommendedReturn !== undefined) {
      invalid(
        'The owner recommends no checkpoint for a decision request; decide on it with a return instead.',
      );
    }

    if (recommendation !== undefined) {
      invalid('The owner recommends nothing in a decision request; decide on it instead.');
    }

    return {};
  }

  if (recommendation === undefined) {
    invalid(
      'Say what you recommend and why (--recommend <text> --because <text>), or that you recommend nothing (--no-recommendation).',
    );
  }

  if (recommendation === 'none') {
    if (recommendedReturn !== undefined) {
      invalid(
        'A return is part of a recommendation: say what you recommend and why (--recommend <text> --because <text>), or leave out --recommend-return.',
      );
    }

    return { recommendation };
  }

  const text = recommendation.text.trim();
  const reason = recommendation.reason.trim();
  if (text.length === 0 || reason.length === 0) {
    invalid('A recommendation needs what to decide and why.');
  }

  return {
    recommendation: { text, reason },
    ...(recommendedReturn !== undefined ? { recommendedReturn } : {}),
  };
}
