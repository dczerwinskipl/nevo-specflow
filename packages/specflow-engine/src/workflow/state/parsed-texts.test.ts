import { expect, it, vi } from 'vitest';

import { parsedOnce } from './parsed-texts';

it('parses a text once, a changed text and another kind again, and shares only frozen values', () => {
  const parse = vi.fn((text: string) => ({ list: [text] }));

  const first = parsedOnce('a', 'one', parse);
  expect(parsedOnce('a', 'one', parse)).toBe(first);
  expect(parse).toHaveBeenCalledTimes(1);

  expect(parsedOnce('a', 'two', parse)).toEqual({ list: ['two'] });
  expect(parsedOnce('b', 'one', parse)).not.toBe(first);
  expect(parse).toHaveBeenCalledTimes(3);

  expect(() => first.list.push('x')).toThrow(TypeError);
});

it('does not remember a failure', () => {
  const parse = vi.fn((): object => {
    throw new Error('Not valid.');
  });

  expect(() => parsedOnce('a', 'broken', parse)).toThrow('Not valid.');
  expect(() => parsedOnce('a', 'broken', parse)).toThrow('Not valid.');
  expect(parse).toHaveBeenCalledTimes(2);
});
