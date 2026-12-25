import { AsyncLocalStorage } from 'node:async_hooks';
import { setImmediate as settled } from 'node:timers/promises';

import { expect, it, vi } from 'vitest';

import { createEventBus, type EventFailure } from './index';

interface TestEvents {
  readonly opened: { readonly id: number };
  readonly closed: { readonly id: number };
}

function bus() {
  const failures: EventFailure[] = [];

  return {
    failures,
    events: createEventBus<TestEvents>({ onFailure: (failure) => failures.push(failure) }),
  };
}

it('hands events over in order, each to its handlers in the order they subscribed', async () => {
  const { events } = bus();
  const seen: string[] = [];
  events.on('opened', 'first', ({ id }) => void seen.push(`first ${String(id)}`));
  events.on('closed', 'other', ({ id }) => void seen.push(`closed ${String(id)}`));
  events.on('opened', 'second', ({ id }) => void seen.push(`second ${String(id)}`));

  events.emit('opened', { id: 1 });
  events.emit('closed', { id: 1 });
  events.emit('opened', { id: 2 });
  // The emitter goes on before any handler runs.
  expect(seen).toEqual([]);

  await settled();
  expect(seen).toEqual(['first 1', 'second 1', 'closed 1', 'first 2', 'second 2']);
});

it('waits for no handler', async () => {
  const { events } = bus();
  const seen: number[] = [];
  events.on('opened', 'never ends', () => new Promise(() => undefined));
  events.on('opened', 'next', ({ id }) => void seen.push(id));
  events.emit('opened', { id: 1 });
  events.emit('opened', { id: 2 });
  await settled();
  expect(seen).toEqual([1, 2]);
});

it('reports a handler that throws or rejects, and nothing else notices', async () => {
  const { events, failures } = bus();
  const next = vi.fn();
  const thrown = new Error('thrown');
  const rejected = new Error('rejected');
  events.on('opened', 'throws', () => {
    throw thrown;
  });
  events.on('opened', 'rejects', () => Promise.reject(rejected));
  events.on('opened', 'next', next);

  expect(() => events.emit('opened', { id: 1 })).not.toThrow();
  events.emit('opened', { id: 2 });
  await settled();
  expect(next.mock.calls).toEqual([[{ id: 1 }], [{ id: 2 }]]);
  expect(failures).toHaveLength(4);
  expect(failures).toEqual(
    expect.arrayContaining([
      { type: 'opened', handler: 'throws', error: thrown },
      { type: 'opened', handler: 'rejects', error: rejected },
    ]),
  );
});

it('hands nothing over after a handler left or the bus closed, not even what was emitted before', async () => {
  const { events } = bus();
  const left = vi.fn();
  const stays = vi.fn();
  const leave = events.on('opened', 'left', left);
  events.on('opened', 'stays', stays);
  events.emit('opened', { id: 1 });
  leave();
  await settled();
  expect(left).not.toHaveBeenCalled();
  expect(stays).toHaveBeenCalledTimes(1);

  // The name is free again.
  events.on('opened', 'left', left);
  events.emit('opened', { id: 2 });
  events.close();
  events.emit('opened', { id: 3 });
  await settled();
  expect(left).not.toHaveBeenCalled();
  expect(stays).toHaveBeenCalledTimes(1);
});

it('refuses a second handler of the same name for one event', () => {
  const { events } = bus();
  events.on('opened', 'same', () => undefined);
  events.on('closed', 'same', () => undefined);
  expect(() => events.on('opened', 'same', () => undefined)).toThrow('already handles');
});

it('runs a handler outside the scopes of the operation that emitted', async () => {
  const { events } = bus();
  const scope = new AsyncLocalStorage<string>();
  const seen: (string | undefined)[] = [];
  events.on('opened', 'handler', () => void seen.push(scope.getStore()));
  scope.run('of the emitter', () => events.emit('opened', { id: 1 }));
  await settled();
  expect(seen).toEqual([undefined]);
});
