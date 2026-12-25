import { expect, it, vi } from 'vitest';

import { createTurnEvents } from './turn-events';

const turn = { sessionId: 's', turnId: 't', specId: 'S1', taskId: 'T1', attemptId: 'a' };

function setup(outcome: () => Promise<'completed' | undefined> = () => Promise.resolve(undefined)) {
  const emit = vi.fn();
  const specOf = vi.fn(() => Promise.resolve<string | undefined>('S1'));

  return { emit, specOf, turns: createTurnEvents({ emit }, { outcome, specOf }) };
}

it('says an outcome settled while the Turn still ends once, with its end', async () => {
  const reading = Promise.withResolvers<undefined>();
  const { emit, turns } = setup(() => reading.promise);
  turns.ending('t');
  const ended = turns.ended(turn);
  // Check outcome, after the end already read that the outcome is unknown.
  await turns.settled(turn, 'interrupted');
  reading.resolve(undefined);
  await ended;
  expect(emit.mock.calls).toEqual([['session.turn-ended', { ...turn, outcome: 'interrupted' }]]);
});

it('says an unknown outcome and later its settlement, about the same Turn', async () => {
  const { emit, specOf, turns } = setup(() => Promise.reject(new Error('store')));
  turns.ending('t');
  await turns.ended(turn);
  await turns.settled({ sessionId: 's', turnId: 't' }, 'completed');
  expect(emit.mock.calls).toEqual([
    ['session.turn-ended', { ...turn, outcome: 'unknown' }],
    ['session.turn-ended', { ...turn, outcome: 'completed' }],
  ]);
  expect(specOf).not.toHaveBeenCalled();
});

it('names at most the Specification of a Turn an earlier Runtime started', async () => {
  const { emit, specOf, turns } = setup();
  await turns.settled({ sessionId: 's', turnId: 't' }, 'interrupted');
  specOf.mockRejectedValueOnce(new Error('store'));
  await turns.settled({ sessionId: 's', turnId: 'u' }, 'interrupted');
  expect(emit.mock.calls).toEqual([
    ['session.turn-ended', { sessionId: 's', turnId: 't', specId: 'S1', outcome: 'interrupted' }],
    ['session.turn-ended', { sessionId: 's', turnId: 'u', outcome: 'interrupted' }],
  ]);
});
