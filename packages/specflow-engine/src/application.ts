import { runFreshVerification, runReadRequest } from './project/request-verification-memo';
import type { CheckoutQuiescence } from './specs/lifecycle/checkout-quiescence-port';
import type { ClosingPort } from './specs/lifecycle/closing/host';
import type { SpecificationExitGuard } from './specs/lifecycle/exit-guard';
import type { AttemptCommitHolds } from './specs/uncommitted/attempts';
import type { ResultAnswer } from './workflow/state/result-answer';
import {
  resolveProjectHome,
  type ResolveProjectHomeOptions,
  type ResolvedProjectHome,
} from './project/home/home';
import {
  WorkspaceRegistryError,
  readWorkspaceRegistry,
  verifyWorkspaceRoot,
  type WorkspaceRegistration,
  type WorkspaceRegistry,
} from './project/workspace/registry/registry';

/**
 * What the Turn of an agent execution may do to the scope (`task.md`) of one Task, as the workflow
 * judges it from what the Engine recorded:
 *
 * - `not-an-attempt`: the execution is a Turn without an agent attempt (an ad hoc Turn): not judged;
 * - `allowed`: the attempt's own Task with `taskScope: edit`, or a draft of the producing step of a
 *   Specification attempt;
 * - `read-only`: the attempt's own Task, its step does not declare `taskScope: edit`;
 * - `other-task`: a Task attempt and another Task (`ownTaskId` names its own);
 * - `not-a-draft`: a Specification attempt and a Task that is not a draft of its producing step;
 * - `unresolved`: the execution, its attempt journal or its pinned step cannot be resolved (a state
 *   that should never exist: refused, never admitted).
 */
export type AgentTaskScopeWrite =
  | { readonly kind: 'not-an-attempt' | 'allowed' | 'read-only' | 'not-a-draft' | 'unresolved' }
  | { readonly kind: 'other-task'; readonly ownTaskId: string };

/** Offline application boundary shared by product CLI and Runtime. */
export interface SpecFlowEngine {
  readonly context: ResolvedProjectHome;
  readonly workspace: WorkspaceRegistration;
  readRegistry(): Promise<WorkspaceRegistry>;
  /** Close's Specification exit gate (D07), composed from the workflow capability. */
  readonly specificationExit: SpecificationExitGuard;
  /**
   * Whether a step of the Specification's run or of one of its Task runs is in progress (its finish
   * commits the execution state with automatic commits off). `undefined` when it cannot be told;
   * absent where no workflow is composed.
   */
  readonly stepInProgress?: (specId: string) => Promise<boolean | undefined>;
  /**
   * The one answer to which uncommitted paths of the checkout `workspaceId` finished agent attempts
   * hold while their own commit (D15) is pending or failed, and which agent executions an attempt
   * commit still takes: workflow admission, document admission, the manual commit, Close and the
   * owner's commit of the execution state all ask it, keyed by the checkout of the Specification
   * they act on. Absent where no workflow is composed.
   */
  readonly attemptCommitHolds?: (workspaceId: string) => Promise<AttemptCommitHolds>;
  /** The owner's saved answers to agents' results (ADR 0049). Absent where no workflow is composed. */
  readonly savedAnswers?: SavedAnswersPort;
  /**
   * Whether the Turn of the agent execution `executionId` may change the scope (`task.md`) of the
   * Task `taskId`: the Task document write asks it before it changes a Task's required document
   * under an owned execution. Absent where no workflow is composed: such a write is then refused
   * (`task-scope-unresolved`, fail closed), the owner's writes are not affected.
   */
  readonly agentTaskScopeWrite?: (
    executionId: string,
    target: { readonly specId: string; readonly taskId: string },
  ) => Promise<AgentTaskScopeWrite>;
  /**
   * Whether an agent can work in a checkout Close would remove, from the host process (the Runtime
   * or the CLI) through `withCheckoutQuiescence`. Absent, Close does not remove a checkout.
   */
  readonly checkoutQuiescence?: CheckoutQuiescence;
  /**
   * The project's Git host and the rights of the person who closes, from the host process through
   * `withClosing`. Absent, no Close goes through a change request.
   */
  readonly closing?: ClosingPort;
}

/** The owner's saved answers, as the admission of an agent and the workflow's reads need them. */
export interface SavedAnswersPort {
  /** Refuses while an answer in the checkout could be applied: the admission of an agent asks it. */
  assertApplied(workspaceId: string): Promise<void>;
  /** The answer to the result of an attempt that is not applied. */
  read(attemptId: string): Promise<ResultAnswer | undefined>;
}

/**
 * The ports one capability supplies to another through the opened Engine, so neither imports the
 * other; the composition root (`./engine`) supplies them.
 */
export interface EnginePorts {
  readonly specificationExit: (engine: SpecFlowEngine) => SpecificationExitGuard;
  readonly stepInProgress?: (
    engine: SpecFlowEngine,
  ) => (specId: string) => Promise<boolean | undefined>;
  readonly attemptCommitHolds?: (
    engine: SpecFlowEngine,
  ) => (workspaceId: string) => Promise<AttemptCommitHolds>;
  readonly savedAnswers?: (engine: SpecFlowEngine) => SavedAnswersPort;
  readonly agentTaskScopeWrite?: (
    engine: SpecFlowEngine,
  ) => NonNullable<SpecFlowEngine['agentTaskScopeWrite']>;
}

/**
 * Read-only admission: never initialize or replace Project Home state implicitly. Use
 * `openSpecFlowEngine` (`./engine`), which supplies the ports.
 */
export async function openEngineBoundary(
  options: ResolveProjectHomeOptions,
  ports: EnginePorts,
): Promise<SpecFlowEngine> {
  // A verification scope of its own: the membership check reuses the Project Home answers of the
  // resolution right before it, never those of an operation that opens the Engine.
  const { context, current } = await runFreshVerification(() => admitCheckout(options));
  const workspace = Object.freeze({ ...current });

  const engine: SpecFlowEngine = {
    context,
    workspace,
    specificationExit: (specId) => ports.specificationExit(engine)(specId),
    ...(ports.stepInProgress
      ? { stepInProgress: (specId: string) => ports.stepInProgress!(engine)(specId) }
      : {}),
    ...(ports.attemptCommitHolds
      ? {
          attemptCommitHolds: (workspaceId: string) =>
            ports.attemptCommitHolds!(engine)(workspaceId),
        }
      : {}),
    ...(ports.savedAnswers
      ? {
          savedAnswers: {
            assertApplied: (workspaceId) => ports.savedAnswers!(engine).assertApplied(workspaceId),
            read: (attemptId) => ports.savedAnswers!(engine).read(attemptId),
          },
        }
      : {}),
    ...(ports.agentTaskScopeWrite
      ? {
          agentTaskScopeWrite: (
            executionId: string,
            target: { readonly specId: string; readonly taskId: string },
          ) => ports.agentTaskScopeWrite!(engine)(executionId, target),
        }
      : {}),
    async readRegistry() {
      // Revalidate the physical checkout on each use, including linked
      // incarnation, rather than trusting the original open-time snapshot.
      const latest = await readWorkspaceRegistry(context);
      const registered = latest.workspaces.find(
        (item) => item.workspaceId === workspace.workspaceId && item.root === workspace.root,
      );
      if (!registered) {
        throw new WorkspaceRegistryError(
          'REGISTRY_CONFLICT',
          'The current workspace registration is no longer available.',
        );
      }

      await verifyWorkspaceRoot(context, registered.root, registered);

      return latest;
    },
  };

  return engine;
}

/** Resolves the Project Home and verifies that the caller's checkout is registered with it. */
async function admitCheckout(
  options: ResolveProjectHomeOptions,
): Promise<{ readonly context: ResolvedProjectHome; readonly current: WorkspaceRegistration }> {
  const context = await resolveProjectHome(options);
  const registry = await readWorkspaceRegistry(context);
  const current = registry.workspaces.find((item) => item.root === context.workspace.root);
  if (!current) {
    throw new WorkspaceRegistryError(
      'REGISTRY_CONFLICT',
      'The current Git worktree is not registered with this Project Home.',
    );
  }

  await verifyWorkspaceRoot(context, current.root, current);

  return { context, current };
}

/**
 * READ-path registry snapshot: no Git process. Project Home identity is the one
 * verified when the Engine was opened; this only re-checks on-disk evidence.
 * Mutations must call `engine.readRegistry()` directly (full Git verification).
 */
export function readRegistrySnapshot(engine: SpecFlowEngine): Promise<WorkspaceRegistry> {
  return runReadRequest(() => engine.readRegistry());
}
