import {
  useCallback,
  useLayoutEffect,
  useState,
  type CSSProperties,
  type ForwardedRef,
} from 'react';

/** Hold the real interactive frame; later content scrolls instead of recentering its controls. */
export function useStableDialogSize<T extends HTMLElement>(
  forwardedRef: ForwardedRef<T>,
  enabled: boolean,
  revision: unknown,
): { ref: (node: T | null) => void; style: CSSProperties | undefined } {
  const [node, setNode] = useState<T | null>(null);
  const [height, setHeight] = useState<number>();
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

  useLayoutEffect(() => {
    if (!node || !enabled) {
      setHeight(undefined);

      return;
    }

    let width = node.getBoundingClientRect().width;
    const measure = () => {
      // Temporarily release only this owned dimension; no intermediate frame is painted.
      const previous = node.style.height;
      node.style.height = '';
      const natural = node.getBoundingClientRect().height;
      node.style.height = previous;
      if (natural > 0) {
        setHeight(natural);
      }
    };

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
  }, [node, enabled, revision]);

  return { ref, style: enabled && height !== undefined ? { height } : undefined };
}
