import { highlighter } from '@git-diff-view/lowlight';
import { describe, expect, it } from 'vitest';
import { languageOf } from './language';
import { codeColumns, leadingColumns } from './useWrapLayout';
import {
  breakAfterPunctuation,
  breakLongRuns,
  breakTemplateContent,
  fittingRunWidth,
  lineNumberDigits,
  withLongWordBreaks,
  runWidths,
  ZWSP,
} from './wrapBreaks';

const shown = (text: string) => text.replaceAll(ZWSP, '|');

interface HastNode {
  readonly type: string;
  readonly value?: string;
  readonly properties?: { readonly className?: readonly string[] };
  readonly children?: readonly HastNode[];
}

/** The highlighter's tokens of a line: runs of text by their class path, opportunities removed. */
function tokens(line: string, language: string): [string, string][] {
  const runs: [string, string][] = [];
  const walk = (node: HastNode, classes: string) => {
    if (node.type === 'text') {
      const text = (node.value ?? '').replaceAll(ZWSP, '');
      const last = runs.at(-1);
      if (last?.[0] === classes) {
        last[1] += text;
      } else if (text) {
        runs.push([classes, text]);
      }

      return;
    }

    const own = node.properties?.className?.join(' ');
    for (const child of node.children ?? []) {
      walk(child, own ? `${classes}>${own}` : classes);
    }
  };

  walk(highlighter.getAST(line, 'file', language), '');

  return runs;
}

describe('break opportunities and highlighting', () => {
  it.each([
    ['typescript', '  // note: use options.UseOutbox(x, y) here', 'hljs-comment'],
    ['typescript', '  /** Docs for a.b. */', 'hljs-comment'],
    ['typescript', 'const x = 1.5 + .25 + obj.prop.call(a, b);', 'hljs-number'],
    ['tsx', 'return <div className="a">{x}</div>;', 'hljs-tag'],
    ['csharp', '    options.UseOutbox(settings); // done.', 'hljs-comment'],
    ['xml', '<Project Sdk="Microsoft.NET.Sdk"><a href="x/y.z"/></Project>', 'hljs-tag'],
    ['css', '.a > .b { width: calc(100% - 1.5rem); }', 'hljs-selector-class'],
    ['yaml', 'key.name: value/x.y # c.', 'hljs-attr'],
  ])('the highlighter reads %s as written: %s', (language, line, expected) => {
    const patch = `diff --git a/f b/f\n@@ -1 +1 @@\n+${line}`;
    const rendered = withLongWordBreaks(patch, 40).split('\n')[2]!.slice(1);

    expect(tokens(rendered, language)).toEqual(tokens(line, language));
    expect(JSON.stringify(tokens(line, language))).toContain(expected);
  });
});

describe('breakAfterPunctuation', () => {
  it('breaks after punctuation, never inside a name or before whitespace', () => {
    expect(shown(breakAfterPunctuation('options.UseOutbox(settings, cancellation)'))).toBe(
      'options.|UseOutbox(|settings, cancellation)',
    );
    expect(shown(breakAfterPunctuation('std::vector src/Identity.Api'))).toBe(
      'std::|vector src/|Identity.|Api',
    );
  });

  it('breaks at the end of a token, where the next token continues the line', () => {
    expect(shown(breakAfterPunctuation('obj.'))).toBe('obj.|');
  });

  it('never splits a number, a spread, a comment or a tag delimiter', () => {
    expect(shown(breakAfterPunctuation('1.5 ...args // c /* d */ </div> <a/>'))).toBe(
      '1.5 ...|args // c /* d */ </div> <a/>',
    );
  });

  it('is written into the escaped template of each token', () => {
    expect(shown(breakTemplateContent('a.b("<x>")'))).toBe('a.|b(|&quot;&lt;x&gt;&quot;)');
  });
});

describe('breakLongRuns', () => {
  it('breaks a run longer than a continuation line between camelCase words and after - or _', () => {
    expect(shown(breakLongRuns('MessagingOutboxConfiguration', 10))).toBe(
      'Messaging|Outbox|Configuration',
    );
    expect(shown(breakLongRuns('very-long_name', 5))).toBe('very-|long_|name');
    expect(shown(breakLongRuns('MessagingOutboxConfiguration a.b', 40))).toBe(
      'MessagingOutboxConfiguration a.b',
    );
  });

  it('measures the run to the next opportunity, less the hanging indent', () => {
    const line = '        cqrs.AddHandlersFromAssemblyContaining<Program>();';
    const fitting = fittingRunWidth(
      runWidths(`@@ -1 +1 @@
+${line}`),
      45,
    );
    const broken = breakLongRuns(line, fitting);

    expect(shown(broken)).toBe('        cqrs.Add|Handlers|From|Assembly|Containing<Program>();');
    // Every piece between two opportunities fits a continuation line (45 less 8 + 2 of hang).
    const pieces = breakAfterPunctuation(broken.trim()).split(ZWSP);
    expect(Math.max(...pieces.map((piece) => piece.length))).toBeLessThanOrEqual(35);
  });

  it('leaves a run that fits a continuation line alone', () => {
    const line = '    options.UseOutbox(settings);';
    expect(
      breakLongRuns(
        line,
        fittingRunWidth(
          runWidths(`@@ -1 +1 @@
+${line}`),
          45,
        ),
      ),
    ).toBe(line);
  });
});

describe('withLongWordBreaks', () => {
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

  it('changes only the code lines, keeping their markers', () => {
    expect(shown(withLongWordBreaks(patch, 8)).split('\n')).toEqual([
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,2 +1,2 @@ function veryLongFunctionName(a, b)',
      '-old.call|Something|Long(x)',
      ' same.line',
      '\\ No newline at end of file',
      'diff --git a/src/a.ts b/src/a.ts',
      '--- /dev/null',
      '+++ b/src/a-very-long-file-name.ts',
      '@@ -0,0 +1 @@',
      '+x.y',
    ]);
  });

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
