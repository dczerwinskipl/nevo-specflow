import { describe, expect, it } from 'vitest';

import { httpsLink, plainLine, plainMessage, plainText } from './untrusted';

describe('texts written outside SpecFlow', () => {
  it('have no control characters, no turned direction and a bounded length', () => {
    expect(plainLine('a\u001b[31mred\u0000\n\tb \u202Etxt.exe', 100)).toBe('a [31mred  b  txt.exe');
    expect(plainText('one\r\ntwo\u0007', 100)).toBe('one\ntwo');
    expect(plainLine('x'.repeat(50), 10)).toBe(`${'x'.repeat(9)}…`);
    expect(plainMessage('\ta\r\n\tb\u001b\uD800')).toBe('\ta\n\tb \uFFFD');
    // A character of two code units is not cut in half.
    expect(plainLine('😀😀😀', 2)).toBe('😀…');
  });

  it.each([
    ['https://ci.example.com/run/1?a=b#log', 'https://ci.example.com/run/1?a=b#log'],
    ['http://ci.example.com/run/1', undefined],
    ['javascript:alert(1)', undefined],
    ['data:text/html,x', undefined],
    ['//ci.example.com', undefined],
    ['https://user:secret@ci.example.com', undefined],
    [`https://ci.example.com/${'x'.repeat(2000)}`, undefined],
    [null, undefined],
    [undefined, undefined],
  ])('gives the link of %s only when it is https', (value, link) => {
    expect(httpsLink(value)).toBe(link);
  });
});
