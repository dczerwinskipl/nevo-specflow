import type { AttributionFacts } from './attribution';

/**
 * Whitespace-only changes of an agent finish (informational, never a refusal): the accepted changed
 * files whose change is only whitespace or line endings, so the agent can notice an editor or a tool
 * that rewrote line endings (a `.csproj` saved with CRLF, for example) before its attempt commit.
 * Pure: the Git output comes from `engine-facts.ts`.
 */

/** The Git arguments of the two numstat diffs the classification compares (the checkout vs HEAD). */
export const NUMSTAT_ARGS = [
  '-c',
  'core.optionalLocks=false',
  'diff',
  '--numstat',
  '-z',
  '--no-renames',
  '--no-ext-diff',
  '--no-textconv',
] as const;
export const IGNORING_WHITESPACE_ARGS = [
  '--ignore-all-space',
  '--ignore-cr-at-eol',
  '--ignore-blank-lines',
] as const;

/** One numstat line: added and deleted line counts, `binary` when Git counts no lines. */
type NumstatEntry =
  { readonly binary: true } | { readonly added: number; readonly deleted: number };

/** `git diff --numstat -z --no-renames` output by path. */
export function parseNumstat(output: string): ReadonlyMap<string, NumstatEntry> {
  const entries = new Map<string, NumstatEntry>();
  for (const record of output.split('\0')) {
    const match = /^(-|\d+)\t(-|\d+)\t(.+)$/su.exec(record);
    if (!match) {
      continue;
    }

    const [, added, deleted, path] = match;
    entries.set(
      path!,
      added === '-' || deleted === '-'
        ? { binary: true }
        : { added: Number(added), deleted: Number(deleted) },
    );
  }

  return entries;
}

function hasLines(entry: NumstatEntry | undefined): boolean {
  return entry !== undefined && 'added' in entry && entry.added + entry.deleted > 0;
}

/**
 * The candidates whose change is whitespace or line endings only: lines changed, but none once
 * whitespace and CR at line ends are ignored; or no diff entry at all although Git status reports
 * the file (Git normalizes its line endings, `core.autocrlf`). A binary file is never one, nor is an
 * entry with no line changed (`0 0`: a mode change, or content back to HEAD's).
 */
export function classifyWhitespaceOnly(
  candidates: readonly string[],
  numstat: string,
  ignoringWhitespace: string,
): readonly string[] {
  const plain = parseNumstat(numstat);
  const ignoring = parseNumstat(ignoringWhitespace);

  return candidates.filter((path) => {
    const entry = plain.get(path);
    if (entry === undefined) {
      return true;
    }

    return hasLines(entry) && !hasLines(ignoring.get(path));
  });
}

/**
 * The accepted paths a whitespace-only change can be told for: tracked in HEAD and still there
 * (an added, untracked or deleted file is skipped).
 */
export function whitespaceCandidates(
  facts: AttributionFacts | undefined,
  accepted: readonly string[],
): readonly string[] {
  if (facts === undefined || facts.incomplete) {
    return [];
  }

  const wanted = new Set(accepted);

  return facts.paths
    .filter(
      (fact) =>
        wanted.has(fact.path) &&
        !fact.added &&
        fact.sha256 !== null &&
        fact.status?.includes('D') !== true,
    )
    .map((fact) => fact.path);
}

const NOTICE_PATHS_NAMED = 20;

/** The notice of an agent finish whose accepted files include whitespace-only changes. */
export function whitespaceOnlyMessage(paths: readonly string[]): string {
  const shown = paths.slice(0, NOTICE_PATHS_NAMED);
  const more = paths.length - shown.length;
  const named = shown.join(', ') + (more > 0 ? ` and ${String(more)} more` : '');

  return (
    `Only whitespace or line endings changed in: ${named}. If that was not intended, ` +
    'rewrite each file with its original whitespace and line endings using your file tool, then ' +
    'finish again; otherwise keep it and say why in your feedback.'
  );
}
