import { expect, it, vi } from 'vitest';

import { parsedOnce, REMEMBERED_CHARACTERS_MAX } from './parsed-texts';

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

it('drops the least recently used texts past its bound', () => {
  const parse = vi.fn((text: string) => ({ first: text[0] }));
  const [a, b, c] = ['a', 'b', 'c'].map((letter) =>
    letter.repeat(Math.floor(REMEMBERED_CHARACTERS_MAX * 0.4)),
  ) as [string, string, string];

  parsedOnce('large', a, parse);
  parsedOnce('large', b, parse);
  parsedOnce('large', a, parse);
  expect(parse).toHaveBeenCalledTimes(2);

  parsedOnce('large', c, parse);
  parsedOnce('large', a, parse);
  parsedOnce('large', c, parse);
  expect(parse).toHaveBeenCalledTimes(3);

  parsedOnce('large', b, parse);
  expect(parse).toHaveBeenCalledTimes(4);
});

it('does not remember a failure', () => {
  const parse = vi.fn((): object => {
    throw new Error('Not valid.');
  });

  expect(() => parsedOnce('a', 'broken', parse)).toThrow('Not valid.');
  expect(() => parsedOnce('a', 'broken', parse)).toThrow('Not valid.');
  expect(parse).toHaveBeenCalledTimes(2);
});
