import { useCallback, useEffect, useState } from 'react';

/**
 * A list of this many file headers fits their paths again after a resize in a transition
 * (`usePathFit`), so the browser keeps responding while thousands of headers render. A smaller
 * list refits at once. Expand all and Collapse all stay short through progressive mounting.
 */
export const LARGE_LIST = 500;

/** Runs `work` when the browser is idle (soon after a frame where idle callbacks do not exist). */
function whenIdle(work: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const handle = requestIdleCallback(work, { timeout: 200 });

    return () => cancelIdleCallback(handle);
  }

  const handle = setTimeout(work, 16);

  return () => clearTimeout(handle);
}

/**
 * How many of a long list's items are mounted: `first` at once, then `step` more each time the
 * browser is idle, until all are. A large commit shows its first screen of headers at once and the
 * rest arrive below it without holding the page; `ensure` mounts up to an item at once (Jump to
 * file, Alt+↓, the reader scrolling near the end of what is mounted).
 */
export function useProgressiveCount(
  total: number,
  first: number,
  step: number,
): readonly [number, (count: number) => void] {
  const [count, setCount] = useState(() => Math.min(total, first));
  const shown = Math.min(count, total);

  useEffect(() => {
    if (shown >= total) {
      return undefined;
    }

    return whenIdle(() => setCount((current) => Math.min(total, Math.max(current, shown) + step)));
  }, [shown, total, step]);

  // Not clamped to `total`: a caller may grow the list in the same update (Jump to file opening
  // the records), and `shown` clamps to the total of the render that follows.
  const ensure = useCallback(
    (wanted: number) => setCount((current) => Math.max(current, wanted)),
    [],
  );

  return [shown, ensure] as const;
}

/**
 * Which expanded files may mount their diff body. A file opened by the reader (its toggle, Jump to
 * file) is released at once; many expanded together (Expand all, a restored tab) are released
 * `step` at a time when the browser is idle, nearest to `from()` first (the file at the top of the
 * list, then those below it, then those above), so the headers flip at once and the bodies follow.
 */
export function useProgressiveBodies(
  files: readonly { readonly path: string }[],
  expanded: ReadonlySet<string>,
  first: number,
  step: number,
  from: () => number,
): readonly [ReadonlySet<string>, (path: string) => void] {
  const [released, setReleased] = useState<ReadonlySet<string>>(() => {
    const initial = new Set<string>();
    for (const file of files) {
      if (initial.size >= first) {
        break;
      }

      if (expanded.has(file.path)) {
        initial.add(file.path);
      }
    }

    return initial;
  });

  const waiting = files.some((file) => expanded.has(file.path) && !released.has(file.path));

  useEffect(() => {
    if (!waiting) {
      return undefined;
    }

    return whenIdle(() => {
      const start = Math.max(0, Math.min(files.length - 1, from()));
      const order = [...files.slice(start), ...files.slice(0, start).reverse()];
      setReleased((current) => {
        const next = new Set(current);
        let added = 0;
        for (const file of order) {
          if (added >= step) {
            break;
          }

          if (expanded.has(file.path) && !next.has(file.path)) {
            next.add(file.path);
            added += 1;
          }
        }

        return next;
      });
    });
  }, [waiting, released, files, expanded, step, from]);

  const release = useCallback(
    (path: string) =>
      setReleased((current) => (current.has(path) ? current : new Set(current).add(path))),
    [],
  );

  return [released, release] as const;
}
