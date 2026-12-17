/*
 * PRESENTATION MOCK ONLY (#418, contract §7): the `shared/diff-view` wrapper the implementation will
 * own. `@git-diff-view/react` renders the patch; `diffView.css` gives it the contract's look
 * (CodeView type and syntax colours, readable gutter, light hunk headers, divided split, one number
 * column on a narrow viewer, the wrap rules) in both themes.
 */
import { useLayoutEffect, useRef } from 'react';
import { DiffModeEnum, DiffView } from '@git-diff-view/react';
import { highlighter } from '@git-diff-view/lowlight';
import '@git-diff-view/react/styles/diff-view-pure.css';
import './diffView.css';
import { cn, useTheme } from '@nevo/ui';

/** The language of a file by its name; unknown files are plain. */
function languageOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const extension = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
  const byExtension: Record<string, string> = {
    cs: 'csharp',
    ts: 'typescript',
    tsx: 'tsx',
    js: 'javascript',
    json: 'json',
    md: 'markdown',
    yaml: 'yaml',
    yml: 'yaml',
    xml: 'xml',
    csproj: 'xml',
    sh: 'bash',
  };

  return byExtension[extension] ?? 'plaintext';
}

/**
 * Wrap on (§7.4): a line breaks at whitespace or after `.`, `(`, `,`, `/` or `::` first. Only a
 * single identifier longer than the line also breaks between camelCase words or after `-` / `_`.
 * The library renders the text itself, so the mock adds the break opportunities (zero-width spaces)
 * to its text nodes; the implementation's wrapper renders them with the text.
 */
const BREAK_AFTER = /([.,(/]|::)(?=\S)/g;
const WORD = /[A-Za-z0-9_$-]+/g;
const INSIDE_WORD = /([a-z0-9])(?=[A-Z])|([-_])(?=[A-Za-z0-9])/g;
const ZWSP = '​';

/** Characters that fit on a continuation line of this code line (after its hanging indent). */
let measure: CanvasRenderingContext2D | null | undefined;

function columnsOf(item: HTMLElement) {
  measure ??= document.createElement('canvas').getContext('2d');
  const style = getComputedStyle(item);
  if (!measure) {
    return Infinity;
  }

  measure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const ch = measure.measureText('0').width;
  const width =
    item.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);

  return ch > 0 ? Math.max(8, Math.floor(width / ch)) : Infinity;
}

function addBreakOpportunities(root: HTMLElement) {
  for (const item of root.querySelectorAll<HTMLElement>('.diff-line-content-item')) {
    const columns = columnsOf(item);
    const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest('[data-operator]')) {
        continue;
      }

      const text = (node.nodeValue ?? '').replaceAll(ZWSP, '');
      const next = text
        .replace(WORD, (word) =>
          word.length > columns ? word.replace(INSIDE_WORD, `$1$2${ZWSP}`) : word,
        )
        .replace(BREAK_AFTER, `$1${ZWSP}`);
      if (next !== node.nodeValue) {
        node.nodeValue = next;
      }
    }
  }
}

/**
 * Wrapped lines hang (§7.4): continuation lines start at the line's own indentation plus 2 ch.
 * The first line keeps its place (a negative text-indent undoes the extra padding).
 */
function hangWrappedLines(root: HTMLElement) {
  for (const item of root.querySelectorAll<HTMLElement>('.diff-line-content-item')) {
    const code = item.querySelector('.diff-line-syntax-raw, .diff-line-content-raw');
    const text = code?.textContent ?? '';
    const indent = (/^[\t ]*/.exec(text)?.[0] ?? '').replace(/\t/g, '    ').length + 2;
    item.style.paddingInlineStart = `calc(2em + ${indent}ch)`;
    item.style.textIndent = `-${indent}ch`;
  }
}

/**
 * One file's unified or split diff. Its own region scrolls sideways (the line numbers stay pinned);
 * the viewer's list scrolls vertically.
 */
export function DiffPane({
  path,
  previousPath,
  patch,
  mode,
  wrap,
  narrow,
  label,
}: {
  readonly path: string;
  readonly previousPath?: string | undefined;
  readonly patch: string;
  readonly mode: 'unified' | 'split';
  readonly wrap: boolean;
  /** The viewer is under 640 px: one line-number column (§7.2). */
  readonly narrow: boolean;
  /** The scroll region's accessible name ("Diff of src/Identity.Api/Program.cs"). */
  readonly label: string;
}) {
  const { resolvedTheme } = useTheme();
  const lang = languageOf(path);
  const ref = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !wrap) {
      return;
    }

    hangWrappedLines(node);
    addBreakOpportunities(node);
    // Highlighting may replace the text after the first paint.
    const frame = requestAnimationFrame(() => {
      hangWrappedLines(node);
      addBreakOpportunities(node);
    });

    return () => cancelAnimationFrame(frame);
  });

  return (
    <div
      ref={ref}
      // A focusable scroll region: keyboard users scroll the diff sideways (contract §10).
      tabIndex={0}
      role="region"
      aria-label={label}
      className={cn(
        'nevo-diff min-w-0 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring',
        wrap && 'nevo-diff--wrap',
        narrow && mode === 'unified' && 'nevo-diff--one-gutter',
      )}
      data-changes-diff=""
      data-diff-theme={resolvedTheme === 'light' ? 'light' : 'dark'}
    >
      <DiffView
        key={`${path}:${mode}:${wrap ? 'wrap' : 'nowrap'}`}
        data={{
          oldFile: { fileName: previousPath ?? path, fileLang: lang },
          newFile: { fileName: path, fileLang: lang },
          hunks: [patch],
        }}
        registerHighlighter={highlighter}
        diffViewMode={mode === 'split' ? DiffModeEnum.SplitGitHub : DiffModeEnum.Unified}
        diffViewTheme={resolvedTheme === 'light' ? 'light' : 'dark'}
        diffViewHighlight
        diffViewWrap={wrap}
        diffViewFontSize={13}
      />
    </div>
  );
}
