import type { ContinueReadiness, ReviewedFile } from '@nevo/specflow-contracts/specs';

/** What a file of the merge held; `content` is absent where the Runtime does not say it. */
interface HeldFile {
  readonly content: string | undefined;
  readonly isThere: boolean;
}

export type ReviewedFiles = ReadonlyMap<string, HeldFile>;

/** Every file that a merge commit made now would take its content from. */
export const filesOfReadiness = ({
  conflicts,
  included,
  outsideChanges,
}: Pick<ContinueReadiness, 'conflicts' | 'included' | 'outsideChanges'>): ReviewedFiles =>
  new Map(
    [...conflicts, ...included, ...outsideChanges].map(
      ({ path, content, present }) => [path, { content, isThere: present }] as const,
    ),
  );

/**
 * The files that are not what they were when they were reviewed, as far as it is known: a content
 * that the Runtime does not say is neither the same nor another one.
 */
export function changedSince(before: ReviewedFiles, now: ReviewedFiles): readonly string[] {
  return [...new Set([...before.keys(), ...now.keys()])]
    .filter((path) => {
      const was = before.get(path);
      const is = now.get(path);
      if (!was || !is) {
        return true;
      }

      return (
        was.isThere !== is.isThere ||
        (was.content !== undefined && is.content !== undefined && was.content !== is.content)
      );
    })
    .sort();
}

/**
 * Whether two readings of one merge name the same files with the same content. Both come from the
 * Engine in the same way, so a content that only one of them names is another one: the file was
 * deleted or written between them.
 */
export function isSameFiles(one: ReviewedFiles, other: ReviewedFiles): boolean {
  return (
    one.size === other.size &&
    [...one].every(([path, { content, isThere }]) => {
      const found = other.get(path);

      return found?.isThere === isThere && found.content === content;
    })
  );
}

/** The content of each file as the page lists it; `unreadable`: the reader may not see it. */
export type ListedContents = ReadonlyMap<string, string | undefined> | 'unreadable';

/**
 * What the page shows of every file of the review, which goes with the owner's confirmation: always
 * the content of the list its diffs come from, never the one of the merge. `undefined` when the list
 * has another content of some file: then the page does not show what would be confirmed.
 */
export function shownFiles(
  { conflicts, included }: Pick<ContinueReadiness, 'conflicts' | 'included'>,
  listed: ListedContents,
): readonly ReviewedFile[] | undefined {
  const files: ReviewedFile[] = [];
  for (const { path, content, present } of [...conflicts, ...included]) {
    const shown = !present
      ? 'absent'
      : content === undefined || listed === 'unreadable'
        ? 'not-shown'
        : listed.has(path)
          ? listed.get(path)
          : 'unchanged';
    if (shown === undefined) {
      return undefined;
    }

    files.push({ path, shown });
  }

  return files;
}
