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
    ['only a code block', fence, 'FAIL a\\.test\\.ts expected 1'],
    ['a code block in a list item', '- ```\n  npm test\n  ```', 'npm test'],
    ['only a table', '| a | b |\n| - | - |\n| 1 | 2 |', 'a b 1 2'],
    ['a tag first', '<dialog> has no name', '\\<dialog\\> has no name'],
    ['a tag, then more', '<form> submits twice\n\nMore text.', '\\<form\\> submits twice'],
    ['a tag in a heading', '# <dialog> has no name', '\\<dialog> has no name'],
    ['a comment first', '<!-- note -->\n\nText.', 'Text.'],
    ['only a comment', '<!-- note -->', ''],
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
