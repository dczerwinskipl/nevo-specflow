import { useLayoutEffect } from 'react';

/** What a line of a conflict is in the shown diff. */
export type ConflictRow = 'heading' | 'version' | 'end';

export interface ConflictNames {
  /** The version of the branch ("Your branch"). */
  readonly ours: string;
  /** The version both came from (Git's `diff3` style only). */
  readonly base: string;
  /** The version being merged ("main"). */
  readonly theirs: string;
}

export interface ConflictPatch {
  /** The patch with the name of each version in place of Git's marker over it. */
  readonly patch: string;
  /** The lines of its conflicts, by their number in the new file. */
  readonly rows: ReadonlyMap<number, ConflictRow>;
}

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)/;

const MARKER = /^\+(?:(<{7}|\|{7}|>{7})(?: .*)?|(={7}))\r?$/;

/**
 * Reads a file with conflict markers for a person (changes-viewer.md, "Conflicts"): the marker over
 * each version becomes the version's name and the closing one goes. Only whole conflicts, from their
 * opening marker to the closing one: text that only looks like a marker stays as it is. `undefined`
 * when the patch has none, so it is an ordinary diff.
 */
export function withConflictHeadings(
  patch: string,
  names: ConflictNames,
): ConflictPatch | undefined {
  const lines = patch.split('\n');
  const rows = new Map<number, ConflictRow>();
  /** The conflict being read: its lines so far and the names to put over its versions. */
  let open: { rows: Map<number, ConflictRow>; headings: Map<number, string> } | undefined;
  let next: number | undefined;
  for (const [index, line] of lines.entries()) {
    const hunk = HUNK.exec(line);
    if (hunk) {
      next = Number(hunk[1]);
      continue;
    }

    // Before the first hunk, a removed line, "No newline at end of file": not in the new file.
    if (next === undefined || (!line.startsWith('+') && !line.startsWith(' '))) {
      continue;
    }

    const number = next;
    next += 1;
    const marker = MARKER.exec(line);
    switch ((marker?.[1] ?? marker?.[2])?.charAt(0)) {
      case '<':
        open = { rows: new Map([[number, 'heading']]), headings: new Map([[index, names.ours]]) };
        break;
      case '|':
        open?.rows.set(number, 'heading');
        open?.headings.set(index, names.base);
        break;
      case '=':
        open?.rows.set(number, 'heading');
        open?.headings.set(index, names.theirs);
        break;
      case '>':
        open?.rows.forEach((row, at) => rows.set(at, row));
        open?.headings.forEach((name, at) => (lines[at] = `+${name}`));
        if (open) {
          rows.set(number, 'end');
          lines[index] = '+';
        }

        open = undefined;
        break;
      default:
        open?.rows.set(number, 'version');
    }
  }

  return rows.size > 0 ? { patch: lines.join('\n'), rows } : undefined;
}

/**
 * Marks the rendered lines of the conflicts, for `diffView.css`: the renderer offers no per-line
 * hook. It runs before the first paint, and again when the renderer replaces lines.
 */
export function useConflictRows(
  root: HTMLElement | null,
  rows: ReadonlyMap<number, ConflictRow> | undefined,
): void {
  useLayoutEffect(() => {
    if (!root || !rows) {
      return undefined;
    }

    const mark = () => {
      for (const number of root.querySelectorAll<HTMLElement>('[data-line-new-num]')) {
        const row = rows.get(Number(number.dataset.lineNewNum));
        const line = number.closest('tr');
        if (line && row) {
          line.dataset.conflict = row;
        } else {
          delete line?.dataset.conflict;
        }
      }
    };

    // Attributes are not observed: marking calls for no other pass.
    const observer = new MutationObserver(mark);
    observer.observe(root, { childList: true, subtree: true });
    mark();

    return () => observer.disconnect();
  }, [root, rows]);
}
