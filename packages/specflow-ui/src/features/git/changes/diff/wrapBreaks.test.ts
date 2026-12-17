import { describe, expect, it } from 'vitest';
import { languageOf } from './language';
import { leadingColumns } from './useWrapLayout';
import {
  breakLine,
  fittingWordLength,
  withBreakOpportunities,
  wordLengths,
  ZWSP,
} from './wrapBreaks';

const shown = (text: string) => text.replaceAll(ZWSP, '|');

describe('breakLine', () => {
  it('breaks after punctuation, never inside a name that fits', () => {
    expect(shown(breakLine('options.UseOutbox(settings, cancellation)', 80))).toBe(
      'options.|UseOutbox(|settings, cancellation)',
    );
  });

  it('breaks after :: and /', () => {
    expect(shown(breakLine('std::vector src/Identity.Api', 80))).toBe(
      'std::|vector src/|Identity.|Api',
    );
  });

  it('adds no opportunity before whitespace or at the end', () => {
    expect(shown(breakLine('a, b. f(', 80))).toBe('a, b. f(');
  });

  it('breaks a word longer than the line between camelCase words and after - or _', () => {
    expect(shown(breakLine('MessagingOutboxConfiguration', 10))).toBe(
      'Messaging|Outbox|Configuration',
    );
    expect(shown(breakLine('very-long_name', 5))).toBe('very-|long_|name');
    expect(shown(breakLine('MessagingOutboxConfiguration', 40))).toBe(
      'MessagingOutboxConfiguration',
    );
  });
});

describe('withBreakOpportunities', () => {
  const patch = [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -1,2 +1,2 @@ function main(a, b)',
    '-old.call(x)',
    '+new.call(x)',
    ' same.line',
    '\\ No newline at end of file',
    'diff --git a/src/a.ts b/src/a.ts',
    '--- /dev/null',
    '+++ b/src/a.ts',
    '@@ -0,0 +1 @@',
    '+x.y',
  ].join('\n');

  it('changes only the code lines, keeping their markers', () => {
    expect(shown(withBreakOpportunities(patch, 80)).split('\n')).toEqual([
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,2 +1,2 @@ function main(a, b)',
      '-old.|call(|x)',
      '+new.|call(|x)',
      ' same.|line',
      '\\ No newline at end of file',
      'diff --git a/src/a.ts b/src/a.ts',
      '--- /dev/null',
      '+++ b/src/a.ts',
      '@@ -0,0 +1 @@',
      '+x.|y',
    ]);
  });

  it('measures the words of the code lines only', () => {
    expect(wordLengths(patch)).toEqual([1, 3, 4]);
  });
});

describe('fittingWordLength', () => {
  it('is the longest word that fits, stable between two word lengths', () => {
    expect(fittingWordLength([3, 12, 40], 30)).toBe(12);
    expect(fittingWordLength([3, 12, 40], 39)).toBe(12);
    expect(fittingWordLength([3, 12, 40], 40)).toBe(40);
    expect(fittingWordLength([3, 12, 40], 2)).toBe(0);
    expect(fittingWordLength([3, 12, 40], Infinity)).toBe(40);
  });
});

describe('leadingColumns', () => {
  it('counts spaces and a tab as 4', () => {
    expect(leadingColumns('    return x;')).toBe(4);
    expect(leadingColumns('\t  x')).toBe(6);
    expect(leadingColumns('x')).toBe(0);
  });
});

describe('languageOf', () => {
  it.each([
    ['src/Identity.Api/Program.cs', 'cs'],
    ['src/app.tsx', 'tsx'],
    ['config/settings.yml', 'yml'],
    ['src/Identity.Api/Identity.Api.csproj', 'xml'],
    ['Dockerfile', 'dockerfile'],
    ['docs/readme.md', 'md'],
    ['pnpm-lock.lock', 'plaintext'],
    ['.gitignore', 'plaintext'],
    ['LICENSE', 'plaintext'],
  ])('%s is %s', (path, language) => {
    expect(languageOf(path)).toBe(language);
  });
});
