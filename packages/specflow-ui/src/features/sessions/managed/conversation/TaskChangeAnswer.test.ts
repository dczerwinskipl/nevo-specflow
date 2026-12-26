import { expect, it } from 'vitest';
import type { AgentTaskChange } from '@nevo/specflow-contracts/sessions';
import { taskChangeAnswers } from './TaskChangeAnswer';

const change = (state: AgentTaskChange['state'], messageId?: string) =>
  ({ state, ...(messageId ? { messageId } : {}) }) as AgentTaskChange;

it('knows the message that carries each answer', () => {
  const answers = taskChangeAnswers([
    change('replaced', 'm-0'),
    change('allowed', 'm-1'),
    change('denied', 'm-2'),
    change('outdated', 'm-3'),
    change('closed'),
    change('open'),
  ]);

  expect([...answers]).toEqual([
    ['m-1', 'allowed'],
    ['m-2', 'denied'],
    ['m-3', 'outdated'],
  ]);
  expect(taskChangeAnswers(undefined).size).toBe(0);
});
