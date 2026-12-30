import { useAppContentScrollOwner, useWorkspaceBodyScroll } from '@nevo/ui';

/** What scrolls a list in full: on a phone the whole screen, in a column its own body. */
export function useListScroller(): HTMLElement | null {
  const owner = useAppContentScrollOwner();
  const body = useWorkspaceBodyScroll();

  return owner ? owner.element : body;
}
