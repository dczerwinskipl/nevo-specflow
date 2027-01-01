import type { RespondInteraction } from '@nevo/specflow-contracts/sessions';
import { SessionError } from '../errors';
import { questionAnswerError, type QuestionItem } from '../interactions/question-answers';
import { validateDriverFact } from './facts';

/** A native request owns one Work, interaction, admission and delivery key. Never group by queue order. */
export function prepareQuestionRequest(key: string, items: QuestionItem[]) {
  const [first, ...rest] = items;
  if (!first) {
    throw new SessionError('SESSION_INPUT_INVALID', 'Expected a question.');
  }

  const interaction = {
    kind: 'question' as const,
    ...first,
    ...(rest.length ? { additionalQuestions: rest } : {}),
  };
  validateDriverFact({ kind: 'interaction', key, interaction });
  let answered = false;

  return {
    questions: [{ key, interaction }],
    takeAnswers(index: number, response: RespondInteraction) {
      if (index !== 0 || answered) {
        throw new SessionError('INTERACTION_EXPIRED', 'The native question is no longer pending.');
      }

      if (response.kind !== 'question') {
        throw new SessionError('INTERACTION_RESPONSE_INVALID', 'A question answer is required.');
      }

      const error = questionAnswerError(interaction, response);
      if (error) {
        throw new SessionError('INTERACTION_RESPONSE_INVALID', error);
      }

      const answers = [response.answer, ...(response.additionalAnswers ?? [])].map((answer, at) => {
        const labels = answer.optionIds.map(
          (id) => items[at]!.options!.find((option) => option.id === id)!.label,
        );
        if (answer.text?.trim()) {
          labels.push(answer.text);
        }

        return labels;
      });
      answered = true;

      return answers;
    },
  };
}
