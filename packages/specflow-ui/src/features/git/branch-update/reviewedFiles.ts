import type { ContinueReadiness, ReviewedFile } from '@nevo/specflow-contracts/specs';

/** What a file of the merge held; `content` is absent where the Runtime does not say it. */
export interface HeldFile {
  readonly content: string | undefined;
  readonly isThere: boolean;
}

export type ReviewedFiles = ReadonlyMap<string, HeldFile>;

/**
 * A merge that stopped without a conflict: SpecFlow ended before it recorded that Git had merged. No
 * file is to be read on its own then, and one word is about all of it, under this path of no file.
 */
export const WHOLE_MERGE = '';

export const isWithoutConflicts = (
  readiness: Pick<ContinueReadiness, 'conflicts'> | undefined,
): boolean => readiness?.conflicts.length === 0;

/** Every file that a merge commit made now would take its content from. */
export const filesOfReadiness = ({
  conflicts,
  included,
  outsideChanges,
}: Pick<ContinueReadiness, 'conflicts' | 'included' | 'outsideChanges'>): ReviewedFiles =>
  new Map([
    ...(isWithoutConflicts({ conflicts })
      ? [[WHOLE_MERGE, { content: undefined, isThere: true }] as const]
      : []),
    ...[...conflicts, ...included, ...outsideChanges].map(
      ({ path, content, present }) => [path, { content, isThere: present }] as const,
    ),
  ]);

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
 * What the page shows of a file of the merge, which goes with the owner's review of it: always the
 * content of the list its diff comes from, never the one of the merge. `undefined` when the list could
 * not open it: then the page does not show what would be confirmed.
 */
export const shownOf = (
  path: string,
  { content, isThere }: HeldFile,
  listed: ListedContents,
): ReviewedFile['shown'] | undefined =>
  !isThere
    ? 'absent'
    : content === undefined || listed === 'unreadable'
      ? 'not-shown'
      : listed.has(path)
        ? listed.get(path)
        : 'unchanged';
