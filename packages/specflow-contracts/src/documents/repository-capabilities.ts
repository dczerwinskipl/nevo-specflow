import { defineResource } from '@nevo/authorization';

/**
 * The repository resource (ADR 0039): capability `repository.view`, may read the project's
 * repository content and history, checked at the Runtime's project scope `{ projectId }` only, so
 * a grant bounded to a Specification or a Session never admits it. It lets the changes reads of a
 * Specification open any commit reachable from its branch, not only its agent attempt commits.
 * `repository.fetch` (ADR 0044), checked at the same scope, may fetch from the project's remote.
 */
export const RepositoryCapabilities = defineResource({
  name: 'repository',
  actions: {
    View: 'view',
    Fetch: 'fetch',
  },
});
