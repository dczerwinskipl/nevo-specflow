import { describe, expect, it } from 'vitest';
import { briefTextOf } from './briefText';

const fence = ['```text', 'FAIL a.test.ts', '  expected 1', '```'].join('\n');

describe('the start of a text for a compact row', () => {
  it.each([
    ['the first paragraph', 'One.\n\nTwo.', 'One.'],
    ['a line break inside it', 'One\ntwo  \nthree\\\nfour', 'One two three four'],
    ['inline code and emphasis', '`a.ts` **still** fails', '`a.ts` **still** fails'],
    ['a code block directly under the text', `It still fails:\n${fence}`, 'It still fails:'],
    ['a code block first', `${fence}\nIt fails here.`, 'It fails here.'],
    ['nothing but a code block', fence, '` FAIL a.test.ts expected 1 `'],
    ['a table under the text', 'Two cases:\n\n| a | b |\n| - | - |\n| 1 | 2 |', 'Two cases:'],
    ['a table first', '| a | b |\n| - | - |\n| 1 | 2 |\n\nBoth fail.', 'Both fail.'],
    ['an image with a name', '![The login page](a.png)', '![The login page](a.png)'],
    ['an image without a name', '![](a.png)\n\nThe page is empty.', 'The page is empty.'],
    ['a heading', '## 1. Problem\n\nText.', '1\\. Problem'],
    ['a list', '- first\n- second', 'first'],
    ['a quote', '> one\n> two', 'one two'],
    ['nothing to read', '![](a.png)', ''],
  ])('%s', (_name, source, expected) => {
    expect(briefTextOf(source)).toBe(expected);
  });
});
