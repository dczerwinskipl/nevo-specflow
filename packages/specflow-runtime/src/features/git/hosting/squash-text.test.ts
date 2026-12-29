import { SQUASH_MESSAGE_MAX_BYTES } from '@nevo/specflow-contracts/specs';
import { describe, expect, it } from 'vitest';

import { squashBody, squashTitle } from './squash-text';

const body = (description: string, coAuthors: Parameters<typeof squashBody>[0]['coAuthors'] = []) =>
  squashBody({ title: 'feat: a page (#7)', description, coAuthors });
const ann = { name: 'Ann', email: 'ann@example.com' };
const bob = { name: 'Bob', email: 'bob@example.com' };

describe('the text of a squash commit', () => {
  it('has the title of the change request with its number', () => {
    expect(squashTitle({ title: 'feat: a page', reference: '#7' })).toBe('feat: a page (#7)');
  });

  it('is the description as it is', () => {
    const description = [
      '## Why',
      '',
      '- [ ] not done',
      '- [x] done  ',
      '\tindented',
      '![a page](https://example.com/a.png)',
      '',
      'Closes #12',
    ].join('\n');

    expect(body(description)).toBe(description);
    expect(body('one\r\ntwo\rthree\u0007\u202E\n\n')).toBe('one\ntwo\nthree');
    expect(body(' \n')).toBe('');
  });

  it.each([
    ['# A\n\n<!-- Why? -->\n\ntext', '# A\n\ntext'],
    ['<!-- one\n\ntwo -->\ntext', 'text'],
    ['a\n  <!-- x --> <!-- y -->\nb', 'a\nb'],
    ['a\n\n<!-- only the template -->', 'a'],
    ['<!-- x --> text\n<!-- y -->z', 'text\nz'],
    ['~~~\ncode\n~~~\n<!-- y -->\nz', '~~~\ncode\n~~~\nz'],
    ['- ```html\n  <!-- x -->\n  ```\n<!-- y -->\nz', '- ```html\n  <!-- x -->\n  ```\nz'],
    ['- ```html\n  code\n<!-- y -->\nz', '- ```html\n  code\nz'],
    ['```code``` in a line\n<!-- y -->\nz', '```code``` in a line\nz'],
  ])('has no comments that begin a line: %j', (description, expected) => {
    expect(body(description)).toBe(expected);
  });

  it.each([
    'a <!-- x --> b',
    '- ```html\n  <!-- shown -->\n\n  <!-- shown -->\n  ```',
    '1. ```html\n   <!-- shown -->\n   ```',
    '2) ~~~\n   <!-- x\n   ~~~\n\nA paragraph\n\n- ~~~\n  -->\n  ~~~',
    'a <!-- begins here\n\nand is shown, with --> this',
    '<!-- not closed\ntext',
    '\\<!-- shown -->',
    'text\n\n    <!-- code -->',
    'use `<!-- x -->` here',
    '```html\n<!-- x -->\n```',
    '~~~\n```\n<!-- x -->\n~~~',
    '````\n```\n<!-- x -->\n    ````\n<!-- y -->\n````',
    '```\n<!-- never closed fence -->',
  ])('keeps what can be a text: %j', (description) => {
    expect(body(description)).toBe(description);
  });

  it.each([
    ['Text\n\n<!-- a --> <!-- b', 'Text\n\n<!-- b'],
    ['<!-- a --> <!-- b\nmore\ntext', '<!-- b\nmore\ntext'],
    ['<!-- a\nb --> <!-- c\nmore', '<!-- c\nmore'],
  ])('keeps a comment that does not end after one that does: %j', (description, expected) => {
    expect(body(description)).toBe(expected);
  });

  it('is there for every order of comments, fences and lines', () => {
    const parts = ['<!--', '-->', '```', '\n', '- ', 'x '];
    let texts = [''];
    for (let length = 1; length <= 6; length += 1) {
      texts = texts.flatMap((text) => parts.map((part) => text + part));
      for (const text of texts) {
        const written = body(text);
        // Only a whole comment is ever taken out.
        if (!/<!--[^]*-->/u.test(text) && written !== text.trim()) {
          expect.fail(JSON.stringify([text, written]));
        }
      }
    }

    expect(texts).toHaveLength(6 ** 6);
  });

  it('reads a description that is full of beginnings in no time', () => {
    const started = Date.now();
    body('<!--\n'.repeat(13_000));
    body('<!---->'.repeat(9_000));
    body('<!--\n'.repeat(6_000) + '-->\n'.repeat(6_000));
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

describe('the co-authors', () => {
  it('are lines at the end, each address once', () => {
    expect(body('text', [ann, bob, { name: 'Ann B.', email: 'ANN@example.com' }])).toBe(
      'text\n\nCo-authored-by: Ann <ann@example.com>\nCo-authored-by: Bob <bob@example.com>',
    );
    expect(body('', [ann])).toBe('Co-authored-by: Ann <ann@example.com>');
  });

  it('join the trailers of the description and do not repeat them', () => {
    expect(body('text\n\nRefs: #3\nco-authored-by: Ann <Ann@Example.com>', [ann, bob])).toBe(
      'text\n\nRefs: #3\nco-authored-by: Ann <Ann@Example.com>\nCo-authored-by: Bob <bob@example.com>',
    );
  });

  it('are one line each, whatever their name is', () => {
    expect(
      body('', [
        { name: 'A <x>\nCo-authored-by: E', email: 'a\u0007@example.com' },
        { name: ' ', email: 'b@example.com' },
        { name: 'No address', email: '' },
        { name: 'No real one', email: 'x'.repeat(70_000) },
      ]),
    ).toBe(
      'Co-authored-by: A x Co-authored-by: E <a@example.com>\nCo-authored-by: b@example.com <b@example.com>',
    );
  });

  it('stay when a long description is cut', () => {
    const title = 'feat: a page (#7)';
    const text = body('ż'.repeat(65_536), [ann]);
    const size = Buffer.byteLength(`${title}\n\n${text}`);

    expect(text).toMatch(/ż…\n\nCo-authored-by: Ann <ann@example\.com>$/u);
    expect(size).toBeLessThanOrEqual(SQUASH_MESSAGE_MAX_BYTES);
    expect(size).toBeGreaterThan(SQUASH_MESSAGE_MAX_BYTES - 10);
  });

  it('stay also when only the end of a long description names them', () => {
    const text = body(`${'x'.repeat(65_536)}\n\nCo-authored-by: Bob <bob@example.com>`, [ann, bob]);

    expect(text).toMatch(
      /x…\n\nCo-authored-by: Bob <bob@example\.com>\nCo-authored-by: Ann <ann@example\.com>$/u,
    );
  });

  it('do not keep a description whose end is only one long list of trailers', () => {
    const text = body(`text\n\n${'Refs: #3\n'.repeat(8_000)}`, [ann]);

    expect(text).toMatch(/…\n\nCo-authored-by: Ann <ann@example\.com>$/u);
    expect(Buffer.byteLength(text)).toBeLessThan(SQUASH_MESSAGE_MAX_BYTES);
  });
});
