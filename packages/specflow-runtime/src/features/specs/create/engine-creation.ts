import {
  OPERATION_JOURNAL_CORRUPT_CODE,
  specificationCreateSteps,
} from '@nevo/specflow-contracts/operations';
import {
  createSpecificationFromRequest,
  inspectCreateOptions,
  inspectPublicCreateOperation,
  listPublicCreateOperations,
  projectCreatedSpecification,
  readArchetypeCatalogue,
  readPublicCreateOperationRow,
  readRegistrySnapshot,
  willCommitCreatedScaffold,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import type { OperationListSource, OperationSourceRow } from '../../operations';
import type { CreateFirstStep } from './first-step';
import type { SpecificationCreation } from './port';

/**
 * The project Runtime's `SpecificationCreation`: every call goes to the Engine, unchanged.
 * `firstStep` reads the first-step intents, whose agent start is part of a Create operation.
 */
export function createEngineSpecificationCreation(
  engine: SpecFlowEngine,
  options: { readonly firstStep?: Pick<CreateFirstStep, 'read'> } = {},
): SpecificationCreation {
  return {
    // With each archetype's first workflow step, so Create can offer its agent start.
    archetypes: () => readArchetypeCatalogue(engine),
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
    operations: createOperationSource(engine, options.firstStep),
  };
}

/**
 * Create adapter of the operation list: the Engine journals (disk only, no Git, no control lock)
 * mapped onto the public rows. Raw stages never leave the Engine listing; the step checklist is
 * rebuilt from the public vocabulary (`specificationCreateSteps`) exactly like live progress.
 */
function createOperationSource(
  engine: SpecFlowEngine,
  firstStep?: Pick<CreateFirstStep, 'read'>,
): OperationListSource {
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

        // A Create with a first-step intent ends with its agent start: until that is settled the
        // operation is still running, on `starting-agent`.
        const intent = await firstStep?.read(row.operationId).catch(() => undefined);
        const checklist = specificationCreateSteps(
          row.target.kind,
          row.commits === true,
          intent !== undefined,
        );
        const startingAgent = row.state === 'completed' && intent !== undefined && !intent.result;
        const state = startingAgent ? 'in-progress' : row.state;
        const currentStep = startingAgent ? 'starting-agent' : row.currentStep;
        const at = currentStep ? checklist.findIndex((step) => step === currentStep) : -1;
        const steps =
          state === 'completed'
            ? checklist.map((id) => ({
                id,
                status:
                  id === 'starting-agent' && intent?.result?.status === 'not-started'
                    ? ('skipped' as const)
                    : ('done' as const),
              }))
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
          state,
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
          ...(at >= 0 && currentStep && state !== 'completed' ? { currentStep } : {}),
          ...(steps ? { steps } : {}),
          ...(row.startedAt ? { startedAt: row.startedAt } : {}),
          updatedAt: row.updatedAt,
        });
      }

      return rows;
    },
  };
}
