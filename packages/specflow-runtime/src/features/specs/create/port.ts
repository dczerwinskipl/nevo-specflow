import type { ArchetypeCatalogue } from '@nevo/specflow-contracts/documents';
import type { CreatedSpec } from '@nevo/specflow-contracts/specs';
import type {
  CreateSpecificationRequest,
  CreateStageObservation,
  PublicCreateInspection,
  PublicCreateOptions,
} from '@nevo/specflow-engine';

import type { OperationListSource } from '../../operations';

/**
 * What the Create feature needs from a Specification creation backend. The project Runtime
 * implements it over the Engine (`createEngineSpecificationCreation`); handlers, `runCreate` and the
 * operation list know only this port. Adapters call the Engine or reuse its exported rules; they do
 * not restate them. Stage observations and errors are the Engine's types, so progress and error
 * mapping stay shared.
 */
export interface SpecificationCreation {
  archetypes(): Promise<ArchetypeCatalogue>;
  /** `onPolicyProblem` receives an invalid Git policy, which degrades the answer (server log only). */
  options(onPolicyProblem: (problem: unknown) => void): Promise<PublicCreateOptions>;
  /** Whether a created scaffold is committed (Git enabled); selects the progress checklist. */
  willCommit(): Promise<boolean>;
  /** The target of a request that names none: the primary workspace. */
  defaultTarget(): Promise<{ readonly kind: 'existing'; readonly workspaceId: string }>;
  create(
    request: CreateSpecificationRequest,
    observe: (observation: CreateStageObservation) => void,
  ): Promise<CreatedSpec>;
  inspect(operationId: string): Promise<PublicCreateInspection | undefined>;
  /** The journal row of an operation, for the derived status of a non-terminal inspection. */
  row(operationId: string): Promise<{ readonly updatedAt: string } | undefined>;
  /** Operations of kind `specification-create`. */
  readonly operations: OperationListSource;
}
