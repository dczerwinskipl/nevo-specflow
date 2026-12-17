import { describe, expect, it } from 'vitest';
import { languageOf } from './language';
import { codeColumns } from './useWrapLayout';
import {
  breakTemplateContent,
  fittingRunWidth,
  leadingColumns,
  lineNumberDigits,
  longRunBreaks,
  punctuationBreaks,
  runWidths,
} from './wrapBreaks';

/** The text with a `|` at each offset. */
function shown(text: string, offsets: readonly number[]): string {
  let result = '';
  let start = 0;
  for (const offset of offsets) {
    result += `${text.slice(start, offset)}|`;
    start = offset;
  }

  return result + text.slice(start);
}

const punctuated = (text: string) => shown(text, punctuationBreaks(text));
const longRuns = (text: string, fitting: number) => shown(text, longRunBreaks(text, fitting));

describe('punctuationBreaks', () => {
  it('breaks after punctuation, never inside a name or before whitespace', () => {
    expect(punctuated('options.UseOutbox(settings, cancellation)')).toBe(
      'options.|UseOutbox(|settings, cancellation)',
    );
    expect(punctuated('std::vector src/Identity.Api')).toBe('std::|vector src/|Identity.|Api');
  });

  it('breaks at the end of a token, where the next token continues the line', () => {
    expect(punctuated('obj.')).toBe('obj.|');
  });

  it('never splits a number, a spread, a comment or a tag delimiter', () => {
    expect(punctuated('1.5 ...args // c /* d */ </div> <a/>')).toBe(
      '1.5 ...|args // c /* d */ </div> <a/>',
    );
  });
});

describe('breakTemplateContent', () => {
  it('writes <wbr> into the escaped template of each token, the text unchanged', () => {
    expect(breakTemplateContent('a.b("<x>")')).toBe('a.<wbr>b(<wbr>&quot;&lt;x&gt;&quot;)');
    expect(breakTemplateContent('</div> <a/>')).toBe('&lt;/div&gt; &lt;a/&gt;');
    // Characters of the file are text, whatever they are.
    expect(breakTemplateContent('x​.y')).toBe('x​.<wbr>y');
  });

  it.each([
    'options.UseOutbox(settings, cancellation)',
    'a</b> c/>d e/&f g.&h i("j\'k") l::<m> n/"o" p,<q',
    '1.5 ...args // c /* d */ </div> <a/> x/>y',
  ])('finds the opportunities of the text in its escaped HTML: %s', (text) => {
    const escape = (part: string) =>
      part
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
    const expected = shown(text, punctuationBreaks(text)).split('|').map(escape).join('<wbr>');

    expect(breakTemplateContent(text)).toBe(expected);
  });
});

describe('longRunBreaks', () => {
  it('breaks a run longer than a continuation line between camelCase words and after - or _', () => {
    expect(longRuns('MessagingOutboxConfiguration', 10)).toBe('Messaging|Outbox|Configuration');
    expect(longRuns('very-long_name', 5)).toBe('very-|long_|name');
    expect(longRuns('MessagingOutboxConfiguration a.b', 40)).toBe(
      'MessagingOutboxConfiguration a.b',
    );
  });

  it('measures the run to the next opportunity, less the hanging indent', () => {
    const line = '        cqrs.AddHandlersFromAssemblyContaining<Program>();';
    const fitting = fittingRunWidth(runWidths(`@@ -1 +1 @@\n+${line}`), 45);
    const offsets = longRunBreaks(line, fitting);

    expect(shown(line, offsets)).toBe(
      '        cqrs.Add|Handlers|From|Assembly|Containing<Program>();',
    );
    // Every piece between two opportunities fits a continuation line (45 less 8 + 2 of hang).
    const all = [...new Set([...offsets, ...punctuationBreaks(line)])].sort((a, b) => a - b);
    const pieces = shown(
      line.trim(),
      all.map((offset) => offset - 8),
    ).split('|');
    expect(Math.max(...pieces.map((piece) => piece.length))).toBeLessThanOrEqual(35);
  });

  it('leaves a run that fits a continuation line alone', () => {
    const line = '    options.UseOutbox(settings);';
    expect(longRunBreaks(line, fittingRunWidth(runWidths(`@@ -1 +1 @@\n+${line}`), 45))).toEqual(
      [],
    );
  });

  it('reads U+200B and U+E000 of the file as characters of their run', () => {
    expect(longRuns('abcdEf​Gh x.y', 4)).toBe('abcd|Ef​Gh x.y');
    expect(runWidths('@@ -1 +1 @@\n+ab c​d')).toEqual([5]);
  });
});

describe('runWidths', () => {
  const patch = [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -1,2 +1,2 @@ function veryLongFunctionName(a, b)',
    '-old.callSomethingLong(x)',
    ' same.line',
    '\\ No newline at end of file',
    'diff --git a/src/a.ts b/src/a.ts',
    '--- /dev/null',
    '+++ b/src/a-very-long-file-name.ts',
    '@@ -0,0 +1 @@',
    '+x.y',
  ].join('\n');

  it('measures the runs of the code lines only, with their hanging indent', () => {
    expect(runWidths(patch)).toEqual([3, 4, 6, 7, 20]);
  });
});

describe('fittingRunWidth', () => {
  it('is the longest word that fits, stable between two word lengths', () => {
    expect(fittingRunWidth([3, 12, 40], 30)).toBe(12);
    expect(fittingRunWidth([3, 12, 40], 39)).toBe(12);
    expect(fittingRunWidth([3, 12, 40], 40)).toBe(40);
    expect(fittingRunWidth([3, 12, 40], 2)).toBe(0);
    expect(fittingRunWidth([3, 12, 40], Infinity)).toBe(40);
  });
});

describe('code line geometry', () => {
  it('reads the largest line number from the hunk headers', () => {
    expect(lineNumberDigits('@@ -1,5 +1,7 @@\n@@ -990,4 +995,20 @@ x\n')).toBe(4);
    expect(lineNumberDigits('@@ -0,0 +1 @@\n')).toBe(1);
  });

  it('estimates the columns of a line from the diff width', () => {
    // 400 px at 8 px: 50 ch, less two 4-ch number columns and the 4-ch marker indent.
    expect(codeColumns({ width: 400, ch: 8, digits: 3, mode: 'unified', narrow: false })).toBe(38);
    expect(codeColumns({ width: 400, ch: 8, digits: 3, mode: 'unified', narrow: true })).toBe(42);
    expect(codeColumns({ width: 800, ch: 8, digits: 3, mode: 'split', narrow: false })).toBe(42);
  });

  it('counts leading spaces and a tab as 4', () => {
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
