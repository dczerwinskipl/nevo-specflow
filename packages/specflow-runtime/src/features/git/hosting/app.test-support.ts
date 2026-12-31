import Fastify from 'fastify';

import { RUNTIME_FASTIFY_OPTIONS } from '../../../server/app';
import { registerRuntimeErrorHandler } from '../../../server/error-handler';
import { registerSharedContracts } from '../../../server/shared-contracts';
import { AuthorizationForbiddenError, type RequestAuthorization } from '../../auth';
import { createGitFeature } from '../feature';

export const PROJECT = 'project-1';
/** A Specification the caller has no capability on. */
export const FOREIGN = '00000000-0000-4000-8000-000000000002';

export type GitFeatureOptions = Parameters<typeof createGitFeature>[0];

interface Check {
  readonly capability: string;
  readonly scope: Readonly<Record<string, string>>;
}

/**
 * The Git routes for a caller who holds `granted`, each repository capability only at the project, and
 * nothing on the Specifications of `foreign`. One granted as `spec.view@specification` is held on
 * Specifications only, not at the project.
 */
export function gitAppFor(
  granted: readonly string[],
  options: GitFeatureOptions,
  foreign: ReadonlySet<string> = new Set([FOREIGN]),
) {
  const holds = ({ capability, scope }: Check) =>
    !foreign.has(scope.specId ?? '') &&
    (granted.includes(capability) ||
      (scope.specId !== undefined && granted.includes(`${capability}@specification`))) &&
    (!capability.startsWith('repository.') ||
      JSON.stringify(scope) === JSON.stringify({ projectId: PROJECT }));
  const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () =>
      ({
        requireAccess: () => undefined,
        requireCapabilityInAnyScope: () => undefined,
        require: (check: Check) => {
          if (!holds(check)) {
            throw new AuthorizationForbiddenError();
          }
        },
        can: holds,
      }) as unknown as RequestAuthorization,
  });
  void createGitFeature({ ...options, projectId: () => PROJECT }).register?.(app);

  return app;
}
