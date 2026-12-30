import { useSyncExternalStore } from 'react';

const COARSE_POINTER = '(pointer: coarse)';

const query = () => (typeof matchMedia === 'function' ? matchMedia(COARSE_POINTER) : undefined);

function subscribe(onChange: () => void): () => void {
  const pointer = query();
  pointer?.addEventListener('change', onChange);

  return () => pointer?.removeEventListener('change', onChange);
}

/**
 * A touch-first pointer, followed as it changes. Only for sizes a script has to know; how a control
 * looks on touch is the class `pointer-coarse:`.
 */
export const useCoarsePointer = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => query()?.matches ?? false,
    () => false,
  );
