/*
 * PRESENTATION MOCK ONLY (#418, D6): names the tree can tell apart at 240 px. A folder label that
 * does not fit is shortened in the MIDDLE, keeping its distinguishing tail ("NEvo.…Identity.Api");
 * a file name is never shortened: its `+N −M` gives way first. The tree rows truncate at the end
 * and take no full-path tooltip for folders (DS gap, reported), so the mock measures the rendered
 * rows and passes them the shortened label, with the folder's path as the row's title.
 */
import { useLayoutEffect, useState, type RefObject } from 'react';

export interface FitRow {
  /** The row's `data-tree-key`. */
  readonly key: string;
  readonly kind: 'folder' | 'file';
  /** The full label (a folder chain's names, a file name). */
  readonly label: string;
  /** Folders: the full path, for the title. */
  readonly path?: string;
  /** Files: the row shows `+N −M`. */
  readonly counts?: boolean;
}

export interface TreeFit {
  /** Shortened folder labels by row key. */
  readonly labels: ReadonlyMap<string, string>;
  /** File rows whose counts give way to the name. */
  readonly bare: ReadonlySet<string>;
}

const EMPTY: TreeFit = { labels: new Map(), bare: new Set() };
const ELLIPSIS = '…';
const MAJOR = new Set(['/', '.']);
const MINOR = new Set(['-', '_']);

let canvas: HTMLCanvasElement | undefined;

function measurer(font: string) {
  canvas ??= document.createElement('canvas');
  const context = canvas.getContext('2d')!;
  context.font = font;

  return (text: string) => Math.ceil(context.measureText(text).width);
}

/**
 * The label shortened in the middle to `available` px: the first segment when it is short
 * ("NEvo.", "specs/"), an ellipsis and the longest tail that fits, cut at a `/` or `.` boundary
 * first, then at `-`/`_`, then the tail alone, then anywhere.
 */
export function middleEllipsis(
  label: string,
  available: number,
  measure: (text: string) => number,
): string {
  if (measure(label) <= available) {
    return label;
  }

  const first = [...label].findIndex((char) => MAJOR.has(char) || MINOR.has(char));
  const head = first > 0 && first < 8 ? label.slice(0, first + 1) : '';
  const rest = label.slice(head.length);
  const starts = (separators: ReadonlySet<string>) => {
    const found: number[] = [];
    for (let index = 1; index < rest.length; index += 1) {
      const char = rest[index - 1]!;
      if (separators.has(char)) {
        // A path keeps its slash ("…/tasks/t-04"), a dotted name drops its dot ("…Identity.Api").
        found.push(char === '/' ? index - 1 : index);
      }
    }

    return found;
  };

  // Whole segments first, then the tail segment without the head ("…Infrastructure"), and only
  // then a cut inside a word.
  const tries: (readonly [string, number])[] = [
    ...starts(MAJOR).map((start) => [head, start] as const),
    ...starts(MINOR).map((start) => [head, start] as const),
    ...starts(MAJOR).map((start) => ['', start] as const),
    ...Array.from({ length: rest.length }, (_, index) => [head, index + 1] as const),
  ];
  for (const [lead, start] of tries) {
    const shortened = `${lead}${ELLIPSIS}${rest.slice(start)}`;
    if (start > 0 && measure(shortened) <= available) {
      return shortened;
    }
  }

  return ELLIPSIS;
}

/** Fits the rendered rows inside `container` (again whenever its width changes). */
export function useTreeFit(
  container: RefObject<HTMLElement | null>,
  rows: readonly FitRow[],
): TreeFit {
  const [fit, setFit] = useState<TreeFit>(EMPTY);
  const [width, setWidth] = useState(0);
  const [countsWidth] = useState(() => new Map<string, number>());

  useLayoutEffect(() => {
    const node = container.current;
    if (!node) {
      return;
    }

    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.round(entry?.contentRect.width ?? 0)),
    );
    observer.observe(node);

    return () => observer.disconnect();
  }, [container]);

  useLayoutEffect(() => {
    const root = container.current;
    if (!root || width === 0) {
      return;
    }

    const labels = new Map<string, string>();
    const bare = new Set<string>();
    for (const row of rows) {
      const button = root.querySelector<HTMLElement>(`[data-tree-key="${CSS.escape(row.key)}"]`);
      const label = button?.querySelector<HTMLElement>('span[class~="truncate"]');
      if (!button || !label) {
        continue;
      }

      const measure = measurer(getComputedStyle(label).font);
      const available = label.clientWidth;
      if (row.kind === 'folder') {
        const shortened = middleEllipsis(row.label, available, measure);
        if (shortened !== row.label) {
          labels.set(row.key, shortened);
        }

        button.title = row.path ?? row.label;
        continue;
      }

      if (!row.counts) {
        continue;
      }

      const counts = button.parentElement?.querySelector<HTMLElement>('[data-tree-counts]');
      if (counts) {
        // Shown: the counts and the gap before the status letter are what the name would gain.
        countsWidth.set(row.key, counts.getBoundingClientRect().width + 8);
      }

      const room = counts ? available : available - (countsWidth.get(row.key) ?? 0) - 2;
      if (measure(row.label) > room) {
        bare.add(row.key);
      }
    }

    const same =
      labels.size === fit.labels.size &&
      [...labels].every(([key, value]) => fit.labels.get(key) === value) &&
      bare.size === fit.bare.size &&
      [...bare].every((key) => fit.bare.has(key));
    if (!same) {
      setFit({ labels, bare });
    }
  });

  return fit;
}
