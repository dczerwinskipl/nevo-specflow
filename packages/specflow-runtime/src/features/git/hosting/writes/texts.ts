import type { ChangeRequestDraft } from '@nevo/specflow-engine';

const TITLE_MAX = 256;
const DESCRIPTION_MAX = 60_000;
const TYPED = /^[a-z]+(?:\([^()]+\))?!?: /u;

/**
 * The title the form starts with: what the Specification is called, or for a later change request the
 * one Task finished since. Where the repository's titles have a type, it gets `feat: ` and begins with
 * a lower case word, because checks of such titles refuse a capital.
 */
export function proposedTitle({
  specification,
  tasks,
  next,
  typedTitles,
}: Pick<ChangeRequestDraft, 'specification' | 'tasks' | 'next' | 'typedTitles'>): string {
  const [only, ...others] = next ? tasks : [];
  const title = (only !== undefined && others.length === 0 ? only : specification)
    .replace(/\s+/gu, ' ')
    .trim();
  const typed =
    typedTitles && !TYPED.test(title)
      ? `feat: ${title.replace(/^\S+/u, (word) => word.toLowerCase())}`
      : title;

  return [...typed].slice(0, TITLE_MAX).join('');
}

/**
 * The description the form starts with: the template, with the Specification under an empty "Summary"
 * and the finished Tasks under an empty "Changes". Without such a place the Tasks come first. Nothing
 * but these texts gets into it.
 */
export function proposedDescription(
  template: string | undefined,
  { specification, tasks }: Pick<ChangeRequestDraft, 'specification' | 'tasks'>,
): string {
  const done = tasks.map((task) => `- ${task.replace(/\s+/gu, ' ').trim()}`).join('\n');
  if (template === undefined) {
    return done;
  }

  const summarised = filled(template, /^(?:summary|description)$/iu, specification) ?? template;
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
