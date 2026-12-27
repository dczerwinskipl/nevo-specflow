import type { SpecFlowEngine } from '../../../../application';
import {
  manualCommit,
  recoverManualCommitOperation,
  type ManualCommitCommandOptions,
  type ManualCommitCommandResult,
} from '../../../../specs/documents/manual-commit';
import { DocumentError } from '../../../../specs/document-rules/errors';
import { resolveSpecification } from '../../../../specs/discovery';
import { readLedgerRecord } from '../../../../specs/durable';
import {
  errorOfFailedJournal,
  findManualCommitJournal,
  type DeclaredCommitPath,
  type StoredMessage,
} from '../../../../specs/manual-commit';
import { isAnotherCommitRunning, waitWhileRefused } from '../../../../specs/manual-commit/wait';
import { readProjectGitPolicy } from '../../../../version-control/worktrees/config';
import { selectAttemptLedgerEntries } from './selection';

/** A refusal of the commit of agent Turns that is not the manual commit's own. */
export class TurnsCommitRefusal extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'TurnsCommitRefusal';
    this.code = code;
  }
}

export const named = (paths: readonly string[]): string =>
  paths.slice(0, 10).join(', ') +
  (paths.length > 10 ? ` and ${String(paths.length - 10)} more` : '');

/** Seams of the manual commit it runs (tests: its hooks, to stop at a cut point). */
export type TurnsCommitOptions = Pick<ManualCommitCommandOptions, 'deps' | 'commitDeadlineMs'>;

export type TurnsCommitResult =
  | ({ readonly kind: 'done' } & ManualCommitCommandResult)
  | { readonly kind: 'skipped'; readonly reason: 'git-disabled' | 'nothing-to-commit' };

/**
 * One Engine-owned commit of what agent Turns changed through SpecFlow, made through the manual commit
 * whatever the documents commit policy says: the ledger entries of the Specification only `invocations`
 * made, and `declared`. An entry they share with another author refuses it whole. The same operation
 * again completes or repeats the commit it finds, never another one from the ledger. Never inside a
 * lock section.
 */
export async function commitTurnsWork(
  engine: SpecFlowEngine,
  input: {
    readonly operationId: string;
    readonly specId: string;
    /** The checkout the Turns worked in. */
    readonly workspaceId: string;
    /** The Runtime invocations of the Turns. */
    readonly invocations: ReadonlySet<string>;
    readonly declared?: readonly DeclaredCommitPath[];
    /** Added to the refusal of entries shared with another author. */
    readonly mixedHint?: string;
    /**
     * What else has to hold for the commit in the checkout `root`, whose ledger part is `paths`;
     * throws the refusal. `false`: nothing is left to commit.
     */
    readonly assertReady?: (root: string, paths: readonly string[]) => Promise<boolean>;
    readonly message: (slug: string) => StoredMessage;
  },
  options: TurnsCommitOptions & Pick<ManualCommitCommandOptions, 'attemptCommit'> = {},
): Promise<TurnsCommitResult> {
  const { operationId, specId, workspaceId, declared = [] } = input;
  const earlier = await findManualCommitJournal(engine.context, operationId);
  if (earlier !== undefined) {
    if (earlier.stage === 'failed') {
      throw errorOfFailedJournal(earlier);
    }

    const { attemptCommit: _authority, ...recovery } = options;

    return {
      kind: 'done',
      ...(await recoverManualCommitOperation(engine, operationId, 'resume', recovery)),
    };
  }

  if (!(await readProjectGitPolicy(engine.context)).policy.enabled) {
    return { kind: 'skipped', reason: 'git-disabled' };
  }

  const found = await resolveSpecification(engine, specId);
  if (found.status !== 'available') {
    throw new TurnsCommitRefusal(
      'SPEC_SOURCE_UNAVAILABLE',
      'The Specification source is unavailable.',
    );
  }

  if (found.workspaceId !== workspaceId) {
    throw new TurnsCommitRefusal(
      'WORKFLOW_ATTEMPT_MISMATCH',
      'The Specification is no longer in the checkout the agent worked in.',
    );
  }

  const record = await readLedgerRecord(engine.context, workspaceId, {
    kind: 'specification',
    id: specId,
  });
  const ledger = selectAttemptLedgerEntries(record?.entries ?? [], input.invocations);
  if (ledger.mixed.length > 0) {
    throw new TurnsCommitRefusal(
      'ATTEMPT_COMMIT_MIXED_AUTHORS',
      `The agent's uncommitted work shares files with someone else's uncommitted change: ` +
        `${named(ledger.mixed)}. SpecFlow cannot commit one without the other, so nothing was ` +
        `committed.${input.mixedHint !== undefined ? ` ${input.mixedHint}` : ''}`,
    );
  }

  const ready = (await input.assertReady?.(found.workspaceRoot, ledger.paths)) ?? true;
  if (!ready || (ledger.paths.length === 0 && declared.length === 0)) {
    return { kind: 'skipped', reason: 'nothing-to-commit' };
  }

  // The owner may be committing something else of this checkout at the same moment (a decision or a
  // step of another Specification): this commit waits for it.
  const committed = await waitWhileRefused(
    () =>
      manualCommit(
        engine,
        {
          operationId,
          scope: 'specification',
          specId,
          paths: ledger.paths,
          declared,
          authorsJudged: true,
          composed: input.message(found.specification.slug),
        },
        options,
      ),
    isAnotherCommitRunning,
  );

  return { kind: 'done', ...committed };
}

/** Why the commit was not made, with the paths a refusal names. */
export function turnsCommitFailure(error: unknown): {
  readonly code: string;
  readonly message: string;
  readonly gitMessage?: string;
} {
  const code =
    error instanceof DocumentError && error.details?.cause === 'branch-changed'
      ? // Not `MANUAL_COMMIT_CONFLICT`: the files are the agent's, the branch is another.
        'ATTEMPT_COMMIT_BRANCH_CHANGED'
      : error instanceof Error && 'code' in error && typeof error.code === 'string'
        ? error.code
        : 'POST_ACTION_FAILED';
  const message =
    error instanceof Error ? error.message : 'The commit of the agent attempt failed.';
  const paths = pathsOf(error);
  const gitMessage = error instanceof DocumentError ? error.details?.gitMessage : undefined;

  return {
    code,
    // The paths a refusal names (an edit since the step was published, for example).
    message: paths.length > 0 ? `${message} (${named(paths)})` : message,
    ...(gitMessage !== undefined ? { gitMessage } : {}),
  };
}

/** The paths a refusal names in its details, if any. */
function pathsOf(error: unknown): readonly string[] {
  const details =
    error instanceof Error && 'details' in error
      ? (error as { details?: unknown }).details
      : undefined;
  const paths =
    typeof details === 'object' && details !== null && 'paths' in details
      ? (details as { paths?: unknown }).paths
      : undefined;

  return Array.isArray(paths)
    ? paths.filter((path): path is string => typeof path === 'string')
    : [];
}
