import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import type { FastifyInstance, RawServerBase } from 'fastify';

import { requireCapabilityInAnyScope } from '../../auth';
import {
  registerOperationListRoute,
  type OperationListConfig,
  type OperationProgressRegistry,
} from '../../operations';
import { canViewSpec } from '../overview/filter-authorized-specs';
import type { ProjectIdSource } from '../scope';
import type { SpecificationCreation } from './port';

export const SPECS_OPERATIONS_PATH = '/api/specs/operations';

export interface SpecsOperationListOptions {
  /** Absent creation answers 503 OPERATIONS_UNAVAILABLE. */
  readonly creation?: SpecificationCreation | undefined;
  /** The Runtime's project, to scope the spec.view check of each row. */
  readonly projectId?: ProjectIdSource | undefined;
  readonly registry: OperationProgressRegistry;
  readonly config?: Partial<OperationListConfig>;
  readonly now?: () => Date;
}

/** `GET /api/specs/operations`: Create operations, admitted by spec view (see the API reference). */
export function registerSpecsOperationList<RawServer extends RawServerBase>(
  app: FastifyInstance<RawServer>,
  options: SpecsOperationListOptions,
): void {
  registerOperationListRoute(app, {
    path: SPECS_OPERATIONS_PATH,
    summary: 'List Specification operations',
    description:
      "Read-only list of the feature's background operations; the request/inspection for each operation remains authoritative. Caller must have spec.view in some scope; each identified Specification row is independently filtered by spec.view at its trusted scope, and rows without a known Specification require spec.create. Counts are computed after authorization and before status/limit filters; no paths, journal internals or server text are exposed. The list does not run Git or acquire the Engine control lock. The weak ETag ignores generatedAt; an unchanged list answers 304. 400 OPERATION_LIST_QUERY_INVALID rejects invalid status or limit; 503 OPERATIONS_UNAVAILABLE means no Engine or failed source.",
    sources: options.creation ? [options.creation.operations] : undefined,
    registry: options.registry,
    authorize: requireCapabilityInAnyScope({
      resource: SpecCapabilities,
      capability: SpecCapabilities.capabilities.View,
    }),
    // A row of a known spec needs View of that spec. A row with no spec (an unreadable journal, an
    // operation not reserved yet) is only shown to callers who may create specifications.
    canView: (authorization, row) =>
      row.subject?.specId
        ? canViewSpec(authorization, options.projectId?.(), row.subject.specId)
        : authorization.can({
            resource: SpecCapabilities,
            capability: SpecCapabilities.capabilities.Create,
            scope: {},
          }),
    ...(options.config ? { config: options.config } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
}
