import {
  MergeChangeRequestRequestSchema,
  SQUASH_MESSAGE_MAX_BYTES,
} from '@nevo/specflow-contracts/specs';
import { Value } from 'typebox/value';
import { describe, expect, it } from 'vitest';

import { squashBody, squashMessageBytes, squashTitle } from './squash-text';

const body = (description: string, coAuthors: Parameters<typeof squashBody>[0]['coAuthors'] = []) =>
  squashBody({ title: 'feat: a page (#7)', description, coAuthors }).commitBody;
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

describe('a text with more co-authors than there is room for', () => {
  const people = (count: number, name: string) =>
    Array.from({ length: count }, (_, index) => ({
      name: `${name}${String(index)}`,
      email: `${String(index)}@example.com`,
    }));
  const many = people(2_000, 'Ann ');
  const long = people(250, '😀'.repeat(190));
  // The longest title there can be.
  const title = squashTitle({ title: '😀'.repeat(400), reference: '#7' });
  const trailers = 'Refs: #3\nCo-authored-by: Zoe <zoe@example.com>';
  const written = (description: string, coAuthors: typeof many) => {
    const { commitBody, hasAllCoAuthors } = squashBody({ title, description, coAuthors });
    const size = squashMessageBytes(title, commitBody);
    const request = {
      headCommit: 'a'.repeat(40),
      base: 'main',
      via: 'merge',
      method: 'squash',
      commitTitle: title,
      commitBody,
    };
    expect(size).toBeLessThanOrEqual(SQUASH_MESSAGE_MAX_BYTES);
    expect(Value.Check(MergeChangeRequestRequestSchema, request)).toBe(true);

    return { commitBody, hasAllCoAuthors, size };
  };

  describe.each([
    ['very many', many],
    ['very long', long],
  ])('%s', (_, coAuthors) => {
    it.each([
      ['an empty description', '', ''],
      ['a short one', 'Why', 'Why\n\n'],
      ['only trailers', trailers, `${trailers}\n`],
      ['a short one with trailers', `Why\n\n${trailers}`, `Why\n\n${trailers}\n`],
    ])('leaves out whole lines at the end, with %s', (_name, description, beginning) => {
      const { commitBody, hasAllCoAuthors, size } = written(description, coAuthors);

      expect(hasAllCoAuthors).toBe(false);
      expect(commitBody.startsWith(beginning)).toBe(true);
      const lines = commitBody.slice(beginning.length).split('\n');
      expect(lines).toEqual(
        coAuthors
          .slice(0, lines.length)
          .map(({ name, email }) => `Co-authored-by: ${name} <${email}>`),
      );
      // There was no room for one more.
      expect(size).toBeGreaterThan(SQUASH_MESSAGE_MAX_BYTES - 1_000);
    });

    it.each(['', `\n\n${trailers}`])(
      'leaves the beginning of a description that is too long: %j',
      (end) => {
        const { commitBody, hasAllCoAuthors } = written(`${'ż'.repeat(40_000)}${end}`, coAuthors);

        expect(hasAllCoAuthors).toBe(false);
        expect(commitBody).toMatch(/^ż{400,}…\n\n/u);
        expect(commitBody).toContain(`…${end || '\n\nCo-authored-by: '}`);
        expect(commitBody).toMatch(/\nCo-authored-by: [^\n]+ <\d+@example\.com>$/u);
      },
    );
  });

  it('is never longer than a merge accepts, and says whether somebody is missing', () => {
    // Around the number of lines that just have room.
    for (const description of ['', 'Why', trailers, 'x'.repeat(1_000), 'ż'.repeat(40_000)]) {
      expect(written(description, many.slice(0, 1_440)).hasAllCoAuthors).toBe(true);
      expect(written(description, many.slice(0, 1_540)).hasAllCoAuthors).toBe(false);
      for (let count = 1_440; count <= 1_540; count += 1) {
        const coAuthors = many.slice(0, count);
        const { commitBody, hasAllCoAuthors } = written(description, coAuthors);
        expect(commitBody.endsWith(`<${coAuthors.at(-1)!.email}>`)).toBe(hasAllCoAuthors);
      }
    }
  });
});
