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
 * Wrap on (§7.4): a token longer than the rest of the line breaks after `.`, `/`, `,`, `(`, `-`,
 * `_`, `::` or between the words of a camelCase name before it breaks anywhere. The library renders
 * the text itself, so the mock adds the break opportunities (zero-width spaces) to its text nodes;
 * the implementation's wrapper renders them with the text.
 */
const BREAK_AFTER = /([./,(\-_]|::)(?=\S)/g;
const CAMEL = /([a-z])(?=[A-Z])/g;
const ZWSP = '​';

function addBreakOpportunities(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (parent?.closest('.diff-line-content-item') && !parent.closest('[data-operator]')) {
      nodes.push(node as Text);
    }
  }

  for (const node of nodes) {
    const text = node.nodeValue ?? '';
    if (text.includes(ZWSP)) {
      continue;
    }

    const next = text.replace(BREAK_AFTER, `$1${ZWSP}`).replace(CAMEL, `$1${ZWSP}`);
    if (next !== text) {
      node.nodeValue = next;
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

    addBreakOpportunities(node);
    hangWrappedLines(node);
    // Highlighting may replace the text after the first paint.
    const frame = requestAnimationFrame(() => {
      addBreakOpportunities(node);
      hangWrappedLines(node);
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
