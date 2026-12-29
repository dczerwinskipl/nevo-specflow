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
    ['a <!-- x -->b', 'a b'],
    ['a\n  <!-- x --> <!-- y -->\nb', 'a\nb'],
    ['a\n\n<!-- only the template -->', 'a'],
    ['a <!-- not closed', 'a <!-- not closed'],
    ['use `<!-- x -->` here <!-- y -->', 'use `<!-- x -->` here'],
    ['``a ` <!-- x -->`` b', '``a ` <!-- x -->`` b'],
    ['one ` alone <!-- x --> b', 'one ` alone  b'],
    ['```html\n<!-- x -->\n```\n<!-- y -->\nz', '```html\n<!-- x -->\n```\nz'],
    ['~~~\n```\n<!-- x -->\n~~~', '~~~\n```\n<!-- x -->\n~~~'],
    ['```\n<!-- never closed fence -->', '```\n<!-- never closed fence -->'],
  ])('has no comments, but keeps them in code: %j', (description, expected) => {
    expect(body(description)).toBe(expected);
  });

  it('reads a description that is full of beginnings in no time', () => {
    const started = Date.now();
    body('<!--'.repeat(16_000));
    body(Array.from({ length: 300 }, (_, index) => '`'.repeat(index + 1)).join(' '));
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
});
