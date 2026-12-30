/**
 * Reads the patch of a file that can hold conflict markers with every conflict whole. Against the
 * branch, the branch's own side of a conflict is unchanged lines, so a long one is cut out between two
 * hunks. `read` takes further options of the diff; it runs again only when a conflict was cut.
 */
export async function readWithWholeConflicts(
  read: (options: readonly string[]) => Promise<string | undefined>,
): Promise<string | undefined> {
  const patch = await read([]);
  const hidden = patch === undefined ? 0 : linesHiddenInConflicts(patch);

  return hidden === 0 ? patch : read([`--inter-hunk-context=${String(hidden)}`]);
}

/** The most lines between two hunks that are inside of one conflict. */
function linesHiddenInConflicts(patch: string): number {
  let most = 0;
  /** The marker that ends the open conflict; one in the version both sides started from is longer. */
  let end: string | undefined;
  /** The first line of the new file after the last hunk. */
  let next = 0;
  for (const line of patch.split('\n')) {
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/u.exec(line);
    if (hunk !== null) {
      const start = Number(hunk[1]);
      if (end !== undefined) {
        most = Math.max(most, start - next);
      }

      next = start + Number(hunk[2] ?? 1);
    } else if (end === undefined) {
      end = /^\+(<{7,})(?=\s|$)/u.exec(line)?.[1]?.replaceAll('<', '>');
    } else if (/^\+(>{7,})(?=\s|$)/u.exec(line)?.[1] === end) {
      end = undefined;
    }
  }

  return most;
}
