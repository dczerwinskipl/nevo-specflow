import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ForwardedRef,
} from 'react';

function measureNaturalHeight(node: HTMLElement): number {
  // Release only our dimension; any currently committed viewport cap remains authoritative.
  const previous = node.style.height;
  node.style.height = '';
  const natural = node.getBoundingClientRect().height;
  node.style.height = previous;

  return natural;
}

/** Hold the real interactive frame; later content scrolls instead of recentering its controls. */
export function useStableDialogSize<T extends HTMLElement>(
  forwardedRef: ForwardedRef<T>,
  enabled: boolean,
  revision: unknown,
): { ref: (node: T | null) => void; style: CSSProperties | undefined } {
  const [node, setNode] = useState<T | null>(null);
  const [height, setHeight] = useState<number>();
  const committedConstraint = useRef<{ node: T; maxHeight: string } | undefined>(undefined);
  const ref = useCallback(
    (element: T | null) => {
      setNode(element);
      if (typeof forwardedRef === 'function') {
        forwardedRef(element);
      } else if (forwardedRef) {
        forwardedRef.current = element;
      }
    },
    [forwardedRef],
  );

  const measure = useCallback(() => {
    if (!node) {
      return;
    }

    const natural = measureNaturalHeight(node);
    if (natural > 0) {
      setHeight(natural);
    }
  }, [node]);

  useLayoutEffect(() => {
    if (!node || !enabled) {
      setHeight(undefined);

      return;
    }

    let width = node.getBoundingClientRect().width;
    measure();
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => {
            const next = node.getBoundingClientRect().width;
            if (next !== width) {
              width = next;
              measure();
            }
          });
    observer?.observe(node);
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
    };
  }, [node, enabled, revision, measure]);

  // Keyboard avoidance commits its cap after the raw visualViewport event. Synchronize with
  // that committed DOM constraint before paint, including cap removal, rather than retaining a
  // measurement made under the preceding keyboard state. Other renders do not rebase the frame.
  useLayoutEffect(() => {
    if (!node || !enabled) {
      committedConstraint.current = undefined;

      return;
    }

    const previous = committedConstraint.current;
    const maxHeight = node.style.maxHeight;
    if (previous?.node === node && previous.maxHeight === maxHeight) {
      return;
    }

    committedConstraint.current = { node, maxHeight };
    measure();
  });

  return { ref, style: enabled && height !== undefined ? { height } : undefined };
}
