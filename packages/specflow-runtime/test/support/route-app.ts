import Fastify from 'fastify';

import { RUNTIME_FASTIFY_OPTIONS } from '../../src/server/app';
import { registerSharedContracts } from '../../src/server/shared-contracts';

/**
 * A bare Fastify instance for a test that registers Runtime routes without the composed app. It
 * has the shared contracts registered, as `configureRuntimeApp` gives every route: a route schema
 * that references a shared contract compiles only where the contract is registered. It has the
 * Runtime's validation too (Fastify's default turns the text of an address into numbers and
 * booleans, which the Runtime refuses), and its serializer factory: Fastify's default takes seconds
 * per app with these contracts.
 */
export function routeTestApp() {
  const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);

  return app;
}
