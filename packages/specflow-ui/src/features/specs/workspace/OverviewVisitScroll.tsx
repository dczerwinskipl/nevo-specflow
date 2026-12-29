import { WorkspaceVisitScroll } from '../../../app/navigation/WorkspaceVisitScroll';

/** The Overview's scroller as the router's scroll restoration knows it (`router.tsx`). */
export const overviewScrollRestorationId = 'specification-overview';

/**
 * Preserves and restores the Specification Overview's primary scroll position across visits.
 */
export function OverviewVisitScroll() {
  return <WorkspaceVisitScroll id={overviewScrollRestorationId} />;
}
