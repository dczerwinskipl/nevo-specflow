import type { ContinueReadiness } from '@nevo/specflow-contracts/specs';

/** What a file of the merge held; `content` is absent where the Runtime does not say it. */
interface ReviewedFile {
  readonly content: string | undefined;
  readonly isThere: boolean;
}

export type ReviewedFiles = ReadonlyMap<string, ReviewedFile>;

/** Every file that a merge commit made now would take its content from. */
export const filesOfReadiness = ({
  conflicts,
  included,
  outsideChanges,
}: Pick<ContinueReadiness, 'conflicts' | 'included' | 'outsideChanges'>): ReviewedFiles =>
  new Map([
    ...conflicts.map(
      ({ path, content, present }) => [path, { content, isThere: present }] as const,
    ),
    ...[...included, ...outsideChanges].map(
      ({ path, content }) => [path, { content, isThere: true }] as const,
    ),
  ]);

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
