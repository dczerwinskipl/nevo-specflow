import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

/** Holds the layout until the returned function is called. Without an owner nothing is held. */
const LayoutHoldContext = createContext<() => () => void>(() => () => undefined);

export const LayoutHoldProvider = LayoutHoldContext.Provider;

/**
 * Keeps the layout below in its present mode while this component is mounted. For a view that
 * covers the window and belongs to the content under it: a layout that switches at a width (a
 * turned phone) renders another tree, and the covering view would be unmounted with the content.
 */
export function useHoldLayout() {
  const hold = useContext(LayoutHoldContext);

  useLayoutEffect(() => hold(), [hold]);
}

/** The owner's side: the measured `width`, or the one it had when the layout began to be held. */
export function useHeldWidth(width: number | undefined) {
  const [held, setHeld] = useState<{ width: number | undefined }>();
  const latest = useRef(width);
  useLayoutEffect(() => {
    latest.current = width;
  });

  const hold = useCallback(() => {
    setHeld({ width: latest.current });

    return () => setHeld(undefined);
  }, []);

  return useMemo(() => ({ width: held ? held.width : width, hold }), [held, hold, width]);
}
