import type { Interaction, RespondInteraction } from '@nevo/specflow-contracts/sessions';

export const QUESTION_ITEM_BYTES = 24 * 1024;

type Question = Extract<Interaction, { kind: 'question' }>;
export type QuestionItem = NonNullable<Question['additionalQuestions']>[number];
type Response = Extract<RespondInteraction, { kind: 'question' }>;

/** Admission and native delivery must agree on every item before either consumes a request. */
export function questionAnswerError(
  question: QuestionItem & Pick<Question, 'additionalQuestions'>,
  response: Response,
): string | undefined {
  const questions = [question, ...(question.additionalQuestions ?? [])];
  const answers = [response.answer, ...(response.additionalAnswers ?? [])];
  if (answers.length !== questions.length) {
    return 'Answer every question in the request.';
  }

  for (const [index, item] of questions.entries()) {
    const { optionIds, text } = answers[index]!;
    if (text !== undefined && !item.allowText) {
      return 'Question text answer is unsupported.';
    }

    if (text !== undefined && Buffer.byteLength(text) > 16384) {
      return 'Answer exceeds its byte budget.';
    }

    if (!text?.trim() && !optionIds.length) {
      return 'An answer is required.';
    }

    const max = item.maxSelections ?? 1;
    if (optionIds.length > max) {
      return max === 1 ? 'Select one question option.' : 'Too many question options.';
    }

    if (new Set(optionIds).size !== optionIds.length) {
      return 'Duplicate question option.';
    }

    if (optionIds.some((id) => !item.options?.some((option) => option.id === id))) {
      return 'Unknown question option.';
    }
  }

  return undefined;
}
