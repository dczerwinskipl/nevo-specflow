import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mcpQuestionAnswer, prepareMcpQuestion } from './questions';

describe('MCP question mapping', () => {
  it('keeps choice answers structured and preserves literal user text', () => {
    const question = prepareMcpQuestion({
      question: 'Pick scopes',
      allowText: true,
      maxSelections: 1,
      options: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ],
    });
    expect(
      JSON.parse(
        mcpQuestionAnswer(question, {
          requestId: randomUUID(),
          kind: 'question',
          answer: { optionIds: ['b'], text: '/literal user answer' },
        }),
      ),
    ).toEqual({
      selections: [{ id: 'b', label: 'B' }],
      text: '/literal user answer',
    });
  });

  it('rejects impossible questions and answers outside the canonical question contract', () => {
    for (const input of [
      { question: 'Pick', allowText: false },
      { question: 'Pick', maxSelections: 2 },
      {
        question: 'Pick',
        maxSelections: 2,
        options: [
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ],
      },
    ]) {
      expect(() => prepareMcpQuestion(input)).toThrow();
    }

    const question = prepareMcpQuestion({
      question: 'Pick',
      allowText: false,
      options: [{ id: 'a', label: 'A' }],
    });
    expect(() =>
      mcpQuestionAnswer(question, {
        requestId: randomUUID(),
        kind: 'question',
        answer: { optionIds: ['a'] },
        additionalAnswers: [{ optionIds: ['a'] }],
      }),
    ).toThrow();
    for (const answer of [
      { optionIds: [] },
      { optionIds: ['missing'] },
      { optionIds: ['a', 'a'] },
      { optionIds: ['a'], text: 'Unexpected text' },
    ]) {
      expect(() =>
        mcpQuestionAnswer(question, { requestId: randomUUID(), kind: 'question', answer }),
      ).toThrow();
    }

    expect(() =>
      mcpQuestionAnswer(question, {
        requestId: randomUUID(),
        kind: 'permission',
        decision: 'allow',
      }),
    ).toThrow();
  });
});
