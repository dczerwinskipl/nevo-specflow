/*
 * PRESENTATION MOCK ONLY (#418, contract §6 and D11): the `shared/diff-view` wrapper the
 * implementation will own. `@git-diff-view/react` renders the patch; `diffView.css` restyles it to
 * CodeView's look (mono tokens, gutter band, status tints, syntax colours) in both themes.
 */
import { DiffModeEnum, DiffView } from '@git-diff-view/react';
import { highlighter } from '@git-diff-view/lowlight';
import '@git-diff-view/react/styles/diff-view-pure.css';
import './diffView.css';
import { cn, useTheme } from '@nevo/ui';

/** The language of a file by its name; unknown files are plain (contract §6 "Type"). */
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
 * One file's unified or split diff. Its own region scrolls both ways (the line numbers stay pinned
 * sideways); `wrap` wraps long lines at the column.
 */
export function DiffPane({
  path,
  previousPath,
  patch,
  mode,
  wrap,
  label,
}: {
  readonly path: string;
  readonly previousPath?: string | undefined;
  readonly patch: string;
  readonly mode: 'unified' | 'split';
  readonly wrap: boolean;
  /** The scroll region's accessible name ("Diff of examples/…/Program.cs"). */
  readonly label: string;
}) {
  const { resolvedTheme } = useTheme();
  const lang = languageOf(path);

  return (
    <div
      // A focusable scroll region: keyboard users scroll the diff (contract §9).
      tabIndex={0}
      role="region"
      aria-label={label}
      className={cn(
        'nevo-diff min-h-0 flex-1 overflow-auto outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring',
        wrap && 'nevo-diff--wrap',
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
