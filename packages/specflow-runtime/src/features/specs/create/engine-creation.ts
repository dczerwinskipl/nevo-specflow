import {
  OPERATION_JOURNAL_CORRUPT_CODE,
  specificationCreateSteps,
} from '@nevo/specflow-contracts/operations';
import {
  createSpecificationFromRequest,
  inspectCreateOptions,
  inspectPublicCreateOperation,
  listPublicCreateOperations,
  loadProjectCatalogue,
  projectCreatedSpecification,
  readPublicCreateOperationRow,
  readRegistrySnapshot,
  toArchetypeCatalogue,
  willCommitCreatedScaffold,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import type { OperationListSource, OperationSourceRow } from '../../operations';
import type { SpecificationCreation } from './port';

/** The project Runtime's `SpecificationCreation`: every call goes to the Engine, unchanged. */
export function createEngineSpecificationCreation(engine: SpecFlowEngine): SpecificationCreation {
  return {
    async archetypes() {
      return toArchetypeCatalogue(await loadProjectCatalogue(engine));
    },
    options: (onPolicyProblem) => inspectCreateOptions(engine, { onPolicyProblem }),
    willCommit: () => willCommitCreatedScaffold(engine),
    async defaultTarget() {
      // From the verified Project Home (not the HTTP server process cwd or an unverified root).
      return {
        kind: 'existing',
        workspaceId: (await readRegistrySnapshot(engine)).primaryWorkspaceId,
      };
    },
    async create(request, observe) {
      const result = await createSpecificationFromRequest(engine, request, { onStage: observe });

      return projectCreatedSpecification(result);
    },
    inspect: (operationId) => inspectPublicCreateOperation(engine, operationId),
    row: (operationId) => readPublicCreateOperationRow(engine, operationId),
    operations: createOperationSource(engine),
  };
}

/**
 * Create adapter of the operation list: the Engine journals (disk only, no Git, no control lock)
 * mapped onto the public rows. Raw stages never leave the Engine listing; the step checklist is
 * rebuilt from the public vocabulary (`specificationCreateSteps`) exactly like live progress.
 */
function createOperationSource(engine: SpecFlowEngine): OperationListSource {
  return {
    kind: 'specification-create',
    async list() {
      const rows: OperationSourceRow[] = [];
      for (const row of await listPublicCreateOperations(engine)) {
        if (row.unreadable || !row.target) {
          rows.push({
            operationId: row.operationId,
            state: 'recovery-required',
            code: OPERATION_JOURNAL_CORRUPT_CODE,
            updatedAt: row.updatedAt,
          });
          continue;
        }

        const checklist = specificationCreateSteps(row.target.kind, row.commits === true);
        const at = row.currentStep ? checklist.findIndex((step) => step === row.currentStep) : -1;
        const steps =
          row.state === 'completed'
            ? checklist.map((id) => ({ id, status: 'done' as const }))
            : at >= 0
              ? checklist.map((id, index) => ({
                  id,
                  status:
                    index < at
                      ? ('done' as const)
                      : index === at
                        ? ('running' as const)
                        : ('pending' as const),
                }))
              : undefined;
        rows.push({
          operationId: row.operationId,
          state: row.state,
          ...(row.title !== undefined ? { title: row.title } : {}),
          subject: {
            ...(row.specId ? { specId: row.specId } : {}),
            ...(row.slug ? { slug: row.slug } : {}),
          },
          target: {
            workspaceKind: row.target.kind,
            workspaceId: row.target.workspaceId,
            ...(row.target.branch ? { branch: row.target.branch } : {}),
          },
          ...(at >= 0 && row.currentStep && row.state !== 'completed'
            ? { currentStep: row.currentStep }
            : {}),
          ...(steps ? { steps } : {}),
          ...(row.startedAt ? { startedAt: row.startedAt } : {}),
          updatedAt: row.updatedAt,
        });
      }

      return rows;
    },
  };
}
