import { afterEach, expect, it } from 'vitest';

import { inPortions, readTexts, visitTexts } from '../../src/specs/branch-update/file-texts';
import { git } from '../support/git-project';
import { removeRepositories, repository } from '../support/merged-work';

afterEach(removeRepositories);

it('makes portions within a limit, and one of its own for what is larger', () => {
  const sizes = (most: number, ...all: readonly number[]) =>
    inPortions(
      all.map((size) => ({ size })),
      most,
    ).map((portion) => portion.map(({ size }) => size));

  expect(sizes(10)).toEqual([]);
  expect(sizes(10, 4, 6, 1, 12, 3, 7)).toEqual([[4, 6], [1], [12], [3, 7]]);
});

it('reads each version of a file once, whatever the portions', { timeout: 60_000 }, async () => {
  const contents = [
    'zażółć\n',
    'zażółć\nmore\n',
    '',
    'no newline',
    'a\0b\n',
    `${'long '.repeat(40)}\n`,
  ];
  const { root, commit } = await repository();
  await commit('main', Object.fromEntries(contents.map((content, index) => [`${index}`, content])));
  const entries = contents.map((_, index) => `100644 ${git(root, 'rev-parse', `main:${index}`)}`);
  const texts = contents.filter((content) => !content.includes('\0') && content.length < 200);

  for (const portionBytes of [1, 20, 1000]) {
    const seen: string[] = [];
    const visit = (_: string, text: string) => seen.push(text);
    await visitTexts(root, [...entries, ...entries, undefined], visit, {
      maxBytes: 199,
      portionBytes,
    });
    expect(seen).toEqual(texts);
  }

  const textOf = await readTexts(root, entries);
  expect(entries.map(textOf)).toEqual(
    contents.map((text) => (text.includes('\0') ? undefined : text)),
  );
  expect(textOf(undefined)).toBeUndefined();
});
