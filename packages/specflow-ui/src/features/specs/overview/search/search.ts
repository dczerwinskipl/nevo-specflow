import type { SpecOverviewItem, SpecPullRequest, SpecsCollection, SpecsOverview } from '../model';

/** From this many rows the list is long enough to offer a search (always in the archive). */
const searchThreshold = 12;

export function filterSpecsOverview(
  projection: SpecsOverview,
  query: string,
  pullRequests?: ReadonlyMap<string, SpecPullRequest>,
): SpecsOverview {
  const term = query.trim().toLowerCase();
  if (!term) {
    return projection;
  }

  const matches = (item: SpecOverviewItem) =>
    [
      item.title,
      item.key ?? '',
      ...(item.tags ?? []),
      ...(projection.collection === 'archive'
        ? (item.pullRequests ?? []).map((pr) => `PR #${pr.number}`)
        : [pullRequests?.get(item.id)?.reference ?? '']),
    ].some((field) => field.toLowerCase().includes(term));

  // Narrowed per collection: the item type differs between the two projections.
  return projection.collection === 'archive'
    ? { ...projection, items: projection.items.filter(matches) }
    : { ...projection, items: projection.items.filter(matches) };
}

/**
 * The search box stays while a term is typed, so clearing the results never removes it. An empty
 * collection has nothing to search, so the archive offers it only once it has a specification.
 */
export function isSearchable(
  collection: SpecsCollection,
  term: string,
  projection: SpecsOverview | undefined,
): boolean {
  const count = projection?.items.length ?? 0;

  return (
    (collection === 'archive' && count > 0) || term.trim().length > 0 || count >= searchThreshold
  );
}
