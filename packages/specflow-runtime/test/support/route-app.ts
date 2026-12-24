import Fastify from 'fastify';

import { buildReferencedSchemaSerializer } from '../../src/server/serializer';
import { registerSharedContracts } from '../../src/server/shared-contracts';

/**
 * A bare Fastify instance for a test that registers Runtime routes without the composed app. It
 * has the shared contracts registered, as `configureRuntimeApp` gives every route: a route schema
 * that references a shared contract compiles only where the contract is registered. It has the
 * Runtime's serializer factory too: Fastify's default takes seconds per app with these contracts.
 */
export function routeTestApp() {
  const app = Fastify({
    schemaController: { compilersFactory: { buildSerializer: buildReferencedSchemaSerializer } },
  });
  registerSharedContracts(app);

  return app;
}
