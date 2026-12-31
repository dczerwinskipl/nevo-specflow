import type { ChangeRequestDraft } from '@nevo/specflow-engine';

const TITLE_MAX = 256;
const DESCRIPTION_MAX = 60_000;
const TYPED = /^[a-z]+(?:\([^()]+\))?!?: /u;

type Proposed = Pick<ChangeRequestDraft, 'specification' | 'tasks'> &
  Partial<Pick<ChangeRequestDraft, 'branch' | 'commits'>>;

/**
 * The title the form starts with: what the Specification is called, or for a later change request the
 * one Task finished since. A branch by its name has the subject of its only commit, or its own name in
 * words. Where the repository's titles have a type, it gets `feat: `, or the one in the name of such a
 * branch, and begins with a lower case word, because checks of such titles refuse a capital.
 */
export function proposedTitle({
  specification,
  branch = '',
  commits,
  tasks,
  next,
  typedTitles,
}: Proposed & Pick<ChangeRequestDraft, 'next' | 'typedTitles'>): string {
  const title = (onlyOf(commits ?? (next ? tasks : [])) ?? specification ?? inWords(branch))
    .replace(/\s+/gu, ' ')
    .trim();
  const typed =
    typedTitles && !TYPED.test(title)
      ? `${commits ? typeOf(branch) : 'feat'}: ${title.replace(/^\S+/u, (word) => word.toLowerCase())}`
      : title;

  return [...typed].slice(0, TITLE_MAX).join('');
}

const onlyOf = ([only, ...others]: readonly string[]): string | undefined =>
  others.length === 0 ? only : undefined;

/** The types of Conventional Commits. `fix/empty-list` has one. */
const BRANCH_TYPE = /^(build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test)\//u;

const typeOf = (branch: string): string => BRANCH_TYPE.exec(branch)?.[1] ?? 'feat';

/** `fix/empty-list` as `Empty list`. */
function inWords(branch: string): string {
  const words = branch
    .replace(/^.*\/(?=.)/u, '')
    .replace(/[-_]+/gu, ' ')
    .trim();

  return words === '' ? branch : words.replace(/^./u, (first) => first.toUpperCase());
}

/**
 * The description the form starts with: the template, with the Specification under an empty "Summary"
 * and the finished Tasks under an empty "Changes", or the commits of a branch by its name when there are
 * several. Without such a place the list comes first. Nothing but these texts gets into it.
 */
export function proposedDescription(
  template: string | undefined,
  { specification, tasks, commits = [] }: Proposed,
): string {
  const list = commits.length > 1 ? commits : tasks;
  const done = list.map((entry) => `- ${entry.replace(/\s+/gu, ' ').trim()}`).join('\n');
  if (template === undefined) {
    return done;
  }

  const summarised =
    (specification === undefined
      ? undefined
      : filled(template, /^(?:summary|description)$/iu, specification)) ?? template;
  const text =
    done === ''
      ? summarised
      : (filled(summarised, /^changes$/iu, done) ?? `${done}\n\n${summarised}`);

  return text.slice(0, DESCRIPTION_MAX);
}

/** `template` with `text` in the section called `name`; `undefined` without one that is empty. */
function filled(template: string, name: RegExp, text: string): string | undefined {
  const lines = template.split('\n');
  const isHeading = (line: string) => /^#{1,6} /u.test(line);
  const start = lines.findIndex(
    (line) => isHeading(line) && name.test(line.replace(/^#+ /u, '').trim()),
  );
  if (start === -1) {
    return undefined;
  }

  const length = lines.slice(start + 1).findIndex(isHeading);
  const end = length === -1 ? lines.length : start + 1 + length;
  const section = lines.slice(start + 1, end).join('\n');
  const [hints] = /^(?:\s*<!--(?:(?!-->)[\s\S])*-->)*/u.exec(section)!;
  // An empty bullet is a place to write, too.
  if (!/^[\s*-]*$/u.test(section.slice(hints.length))) {
    return undefined;
  }

  return [
    ...lines.slice(0, start + 1),
    ...(hints.trim() === '' ? [] : ['', hints.trim()]),
    '',
    text,
    ...(end === lines.length ? [] : ['', ...lines.slice(end)]),
  ].join('\n');
}
