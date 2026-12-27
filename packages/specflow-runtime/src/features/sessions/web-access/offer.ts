/** What an agent has of the web: a search and pages it opens, or the search alone. */
export type WebOffer = 'search-and-pages' | 'search';

/** What each provider offers where a Turn may use the web; one that is not here offers nothing. */
const offers: ReadonlyMap<string, WebOffer> = new Map([
  ['claude', 'search-and-pages'],
  ['codex', 'search-and-pages'],
  ['antigravity', 'search'],
]);

export const webOfferOf = (provider: string): WebOffer | undefined => offers.get(provider);
