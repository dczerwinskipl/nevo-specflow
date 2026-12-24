import { useSecondaryNavigation } from '@nevo/ui';
import { useCallback, useRef, useState } from 'react';

/**
 * How a page shares its width with the Secondary it opened last: a reading surface (a document, the
 * review findings) takes half of the workspace, every other Secondary leaves the page its share.
 * Recorded only once the open succeeded (a leave guard can refuse it), and only by the latest open:
 * an earlier one that settles late never decides the split.
 */
export function useSecondarySplit() {
  const { isOpen } = useSecondaryNavigation();
  const [half, setHalf] = useState(false);
  const latestOpen = useRef(0);
  const recordOpen = useCallback((opening: Promise<boolean>, takesHalf: boolean) => {
    const request = ++latestOpen.current;
    void opening.then((opened) => {
      if (opened && request === latestOpen.current) {
        setHalf(takesHalf);
      }
    });
  }, []);

  return { split: half && isOpen ? ('balanced' as const) : ('primary' as const), recordOpen };
}
