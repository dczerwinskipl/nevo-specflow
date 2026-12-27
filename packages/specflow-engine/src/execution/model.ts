import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';
import type { ResolvedProjectHome } from '../project/home/home';
import type { UnfinishedGitOperation } from '../version-control/git/unfinished-operation';
import { overlaps } from '../specs/durable/claims';

const closed = { additionalProperties: false } as const;
const identifier = Type.String({
  pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
});
const text = Type.String({ minLength: 1, maxLength: 32768 });
export const ExecutionIntentSchema = Type.Object(
  {
    operationId: identifier,
    ownerId: Type.String({ minLength: 1, maxLength: 256 }),
    binding: Type.String({ pattern: '^[0-9a-f]{64}$' }),
    /**
     * The agent attempt the execution is a Turn of (agent step execution): written by the trusted host when it
     * admits the claim, so the attempt's finalize, recovery and authorship (`sameAuthor`) read it
     * from the durable intent. Absent for a Turn without an attempt.
     */
    attempt: Type.Optional(Type.Object({ attemptId: identifier }, closed)),
    /**
     * The branch update (#264) whose conflicts this Turn resolves: written by the trusted host when
     * it admits the claim. An open branch update admits only a Turn that names it and runs in its
     * recorded resolver Session (`ownerId`). Absent for every other Turn.
     */
    branchUpdateOperationId: Type.Optional(identifier),
  },
  closed,
);
const ReceiptSchema = Type.Object(
  {
    invocationId: identifier,
    process: Type.Literal('stopped'),
    outcome: Type.Union([
      Type.Literal('completed'),
      Type.Literal('failed'),
      Type.Literal('cancelled'),
      Type.Literal('interrupted'),
    ]),
  },
  closed,
);
const JournalSchema = Type.Object(
  {
    version: Type.Literal(1),
    projectId: identifier,
    gitInstanceId: identifier,
    intent: ExecutionIntentSchema,
    workspace: Type.Object(
      { workspaceId: identifier, root: text, instanceId: Type.Optional(identifier) },
      closed,
    ),
    registryRevision: Type.Integer({ minimum: 0 }),
    resources: Type.Array(text, { minItems: 1, maxItems: 1 }),
    phase: Type.Union([
      Type.Literal('admitted'),
      Type.Literal('dispatched'),
      Type.Literal('unknown'),
      Type.Literal('settled'),
    ]),
    settlement: Type.Optional(
      Type.Union([
        Type.Object({ kind: Type.Literal('not-dispatched') }, closed),
        Type.Object({ kind: Type.Literal('native-result'), receipt: ReceiptSchema }, closed),
      ]),
    ),
  },
  closed,
);

export type WorkspaceExecutionIntent = Static<typeof ExecutionIntentSchema>;
export type WorkspaceExecutionReceipt = Static<typeof ReceiptSchema>;
export type WorkspaceExecutionJournal = Static<typeof JournalSchema>;

export class WorkspaceExecutionError extends Error {
  /**
   * `EXECUTION_LIMIT`: the project's limit of agents writing at once is reached; nothing was
   * claimed, and the execution may be admitted once another one settles.
   * `EXECUTION_GIT_OPERATION_IN_PROGRESS`: the checkout is in the middle of a Git operation; nothing
   * was claimed, and the execution may be admitted once it ended.
   */
  readonly code:
    | 'EXECUTION_CONFLICT'
    | 'EXECUTION_CORRUPT'
    | 'EXECUTION_RECOVERY_REQUIRED'
    | 'EXECUTION_LIMIT'
    | 'EXECUTION_GIT_OPERATION_IN_PROGRESS';
  /** The unfinished Git operation of `EXECUTION_GIT_OPERATION_IN_PROGRESS`. */
  readonly operation: Pick<UnfinishedGitOperation, 'kind' | 'startedBy'> | undefined;

  constructor(
    code: WorkspaceExecutionError['code'],
    message: string,
    operation?: WorkspaceExecutionError['operation'],
  ) {
    super(message);
    this.name = 'WorkspaceExecutionError';
    this.code = code;
    this.operation = operation;
  }
}
/**
 * The claim of an execution: the whole checkout it runs in (`checkout:`, exclusive), so a second
 * execution, a Close of that checkout, and every Create, document change, manual commit and workflow
 * write of a Specification bound to it are refused while it holds; executions in other checkouts (a
 * Specification's own worktree) run concurrently. The checkout is the physical scope: one working
 * tree, one index, one branch checked out. Containment is cooperative (ADR 0026, ADR 0028): the
 * agent is told to stay in its checkout, and a write elsewhere is detected by that checkout's own
 * baseline and attribution checks, not prevented.
 */
export function executionResources(workspaceId: string): readonly string[] {
  return ['checkout:' + workspaceId];
}

/**
 * Whether the execution's claim holds the checkout `workspaceId`: an execution in that checkout, or
 * a project-wide claim recorded before executions were scoped. Pure.
 */
export function holdsCheckout(
  journal: Pick<WorkspaceExecutionJournal, 'resources'>,
  workspaceId: string,
): boolean {
  return overlaps(journal.resources, ['checkout-scoped:' + workspaceId]);
}

/**
 * Whether `resource` is a claim an execution journal may hold: its checkout's, or the project-wide
 * `project-write:` claim written before executions were scoped (still honoured as project-wide by
 * `overlaps`, so an unsettled one keeps excluding every writer until it settles).
 */
function isExecutionResource(
  context: ResolvedProjectHome,
  workspaceId: string,
  resource: string | undefined,
): boolean {
  return (
    resource === executionResources(workspaceId)[0] ||
    resource === 'project-write:' + context.project.projectId
  );
}

export function parseExecutionJournal(
  context: ResolvedProjectHome,
  operationId: string,
  value: unknown,
): WorkspaceExecutionJournal {
  if (
    !Value.Check(JournalSchema, value) ||
    value.intent.operationId !== operationId ||
    value.projectId !== context.project.projectId ||
    value.gitInstanceId !== context.project.gitInstanceId ||
    value.resources.length !== 1 ||
    !isExecutionResource(context, value.workspace.workspaceId, value.resources[0]) ||
    (value.phase === 'settled') !== Boolean(value.settlement) ||
    (value.settlement?.kind === 'native-result' &&
      value.settlement.receipt.invocationId !== operationId)
  ) {
    throw new WorkspaceExecutionError(
      'EXECUTION_CORRUPT',
      'External execution journal is inconsistent.',
    );
  }

  return value;
}

export function validateExecutionIntent(value: WorkspaceExecutionIntent) {
  if (
    !Value.Check(ExecutionIntentSchema, value) ||
    // A Turn is an agent attempt's or a branch update resolver's, never both.
    (value.attempt !== undefined && value.branchUpdateOperationId !== undefined)
  ) {
    throw new WorkspaceExecutionError(
      'EXECUTION_CONFLICT',
      'A bounded execution identity is required.',
    );
  }
}

export function validateExecutionReceipt(value: WorkspaceExecutionReceipt) {
  if (!Value.Check(ReceiptSchema, value)) {
    throw new WorkspaceExecutionError(
      'EXECUTION_RECOVERY_REQUIRED',
      'Positive native result and process settlement evidence are required.',
    );
  }
}
