export interface Question {
  id: string;
  header?: string;
  text: string;
  options?: readonly { id: string; label: string; description?: string }[];
  maxSelections?: number;
  allowText: boolean;
}

export interface Answer {
  optionIds: string[];
  text: string;
}

export interface Draft {
  index: number;
  answers: Answer[];
}

export function answered(answer: Answer) {
  return answer.optionIds.length > 0 || answer.text.trim().length > 0;
}

export function tooLong(answer: Answer) {
  return new TextEncoder().encode(answer.text.trim()).length > 16384;
}

export function formatQuestions(questions: readonly Question[], answers?: readonly Answer[]) {
  return questions
    .map((question, index) => {
      const answer = answers?.[index];

      return [
        question.header,
        question.text,
        ...(question.options ?? []).map((option) => {
          const mark = answer ? (answer.optionIds.includes(option.id) ? '[x] ' : '[ ] ') : '';

          return `- ${mark}${option.label}${option.description ? ' — ' + option.description : ''}`;
        }),
        answer?.text.trim(),
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n');
}
