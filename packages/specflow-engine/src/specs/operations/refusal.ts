import { GitCapabilityError, type GitCapabilityErrorCode } from '../../git/errors';
import {
  CONTROL_LOCK_RECOVERY_COMMAND,
  ProjectControlLockError,
  type ProjectControlLockErrorCode,
} from '../../project/control-lock';
import { ProjectHomeError, type ProjectHomeErrorCode } from '../../project/home/error';
import {
  WorkspaceRegistryError,
  type WorkspaceRegistryErrorCode,
} from '../../project/workspace/registry/types';
import type { SetAsideBlocker } from '../../workflow/agent/work-snapshot/located';
import { DocumentError } from '../document-rules/errors';
import type { ClaimHolder } from '../durable';
import {
  CloseOperationError,
  type CloseRepositoryBlocker,
  type NotIntegrated,
  type SpecificationExitBlocker,
  type UnfinishedMerge,
  type WorktreeFiles,
} from '../lifecycle';
import { SpecificationError, type SpecificationErrorCode } from '../model';

/** What the person can do about a refused Close. */
export type CloseRefusalReason =
  /** Change something in the repository; `repository` says what. */
  | 'repository'
  | 'workflow'
  | 'agent-working'
  /** Something changed since the Close was prepared: check again. */
  | 'changed-meanwhile'
  /** Another operation uses the checkout or the branch (`heldBy`). */
  | 'held-by-operation'
  /** An earlier Close of the same Specification has to be finished. */
  | 'operation-pending'
  | 'shared-worktree'
  | 'files-need-decision'
  | 'set-aside-work'
  | 'documents-pending'
  /** The branch is not fully merged (`paths`). */
  | 'not-merged'
  /** There is nothing to close this way. */
  | 'not-applicable'
  | 'git-unavailable'
  /** The project cannot be used now; try again. */
  | 'unavailable'
  /** Stopped where only an operator can continue. */
  | 'recovery';

/**
 * A refused Close, for the API and the CLI. `message` is for the person who closes and holds no
 * absolute path. `detail` is the diagnostic text of an error that has no such message of its own.
 */
export interface CloseRefusal {
  readonly code: CloseRefusalCode;
  readonly reason: CloseRefusalReason;
  readonly message: string;
  readonly detail?: string;
  readonly heldBy?: Pick<ClaimHolder, 'kind' | 'operationId'>;
  readonly repository?: readonly CloseRepositoryBlocker[];
  readonly blockers?: readonly SpecificationExitBlocker[];
  /** Why everything of the branch is not proved to be in the integration branch: one thing to do. */
  readonly notIntegrated?: NotIntegrated;
  /** `CLOSE_EXTERNAL_MERGE_MISMATCH`: files that are missing or different in the target. */
  readonly paths?: readonly string[];
  readonly setAsideWork?: readonly SetAsideBlocker[];
  readonly worktree?: WorktreeFiles;
  readonly unfinishedMerge?: UnfinishedMerge;
}

type KnownCode =
  | CloseOperationError['code']
  | GitCapabilityErrorCode
  | ProjectControlLockErrorCode
  | ProjectHomeErrorCode
  | SpecificationErrorCode
  | WorkspaceRegistryErrorCode;

export type CloseRefusalCode = KnownCode | DocumentError['code'];

type Text = readonly [reason: CloseRefusalReason, message: string];

const INSPECT: Text = [
  'recovery',
  'The Close stopped part way. Inspect it with "specs close-inspect".',
];
const TRY_AGAIN: Text = ['unavailable', 'SpecFlow is busy. Try again.'];
const PROJECT: Text = ['unavailable', 'The project folder cannot be used.'];
const REGISTRY: Text = ['recovery', 'The list of worktrees cannot be used.'];
const LOCK: Text = [
  'recovery',
  `The project lock is held by a stopped process. Stop SpecFlow and run "${CONTROL_LOCK_RECOVERY_COMMAND}".`,
];
const GIT_FAILED: Text = ['git-unavailable', 'A Git command failed.'];
const WORKTREE: Text = ['repository', 'The worktree cannot be used.'];

/** The text for an error without one of its own. A new code has to be added here. */
const TEXTS: Readonly<Record<KnownCode, Text>> = {
  CLOSE_INVALID: ['not-applicable', 'The Specification cannot be closed this way.'],
  CLOSE_CONFLICT: ['changed-meanwhile', 'The repository changed meanwhile. Check again.'],
  CLOSE_OPERATION_PENDING: ['operation-pending', 'An earlier Close is not finished.'],
  CLOSE_UNAVAILABLE: ['unavailable', 'The Specification cannot be read.'],
  CLOSE_PREFLIGHT: ['repository', 'The repository cannot be checked.'],
  CLOSE_BLOCKED: ['workflow', 'The Specification has unfinished work.'],
  CLOSE_SHARED_WORKTREE: ['shared-worktree', 'Other Specifications use this worktree.'],
  CLOSE_SECURED_WORK_UNREADABLE: ['recovery', 'The discarded work of agents cannot be read.'],
  CLOSE_SECURED_WORK_CHANGED: [
    'changed-meanwhile',
    'The discarded work of agents changed. Check again.',
  ],
  CLOSE_SET_ASIDE_WORK: [
    'set-aside-work',
    'Agents have set-aside work here. Restore it or drop it.',
  ],
  CLOSE_SECURED_WORK_DELETION_FAILED: [
    'operation-pending',
    'The discarded work of agents was not deleted. Finish the Close again.',
  ],
  CLOSE_EXTERNAL_MERGE_MISMATCH: [
    'not-merged',
    'The target branch does not have all changes of the branch. Merge them first.',
  ],
  CLOSE_EXTERNAL_MERGE_UNSUPPORTED: [
    'not-applicable',
    'Only a worktree can be closed after an external merge.',
  ],
  CLOSE_RECOVERY_REQUIRED: INSPECT,
  CLOSE_ALREADY_MERGING: ['changed-meanwhile', 'The archive is being merged already.'],
  CLOSE_FILES_NEED_DECISION: ['files-need-decision', 'The worktree has files that are not in Git.'],
  CLOSE_JOURNAL_CORRUPT: ['recovery', 'The record of a Close is damaged.'],

  SPEC_VALIDATION_ERROR: ['not-applicable', 'The Specification ID is not valid.'],
  SPEC_SOURCE_INVALID: ['repository', 'The Specification has an invalid specification.yaml.'],
  SPEC_CONFLICT: ['changed-meanwhile', 'The Specification changed meanwhile. Check again.'],
  SPEC_NOT_FOUND: ['not-applicable', 'There is no such Specification.'],

  CONTROL_LOCK_BUSY: TRY_AGAIN,
  CONTROL_LOCK_OWNERSHIP_LOST: TRY_AGAIN,
  CONTROL_LOCK_RECOVERY_REQUIRED: LOCK,
  CONTROL_LOCK_CORRUPT: LOCK,
  CONTROL_LOCK_INVALID_HOME: PROJECT,

  PROJECT_HOME_NOT_FOUND: PROJECT,
  PROJECT_HOME_AMBIGUOUS: PROJECT,
  PROJECT_HOME_INVALID: PROJECT,
  PROJECT_HOME_MISMATCH: [
    'unavailable',
    'The Git repository of the project was replaced. Check it, then restart SpecFlow.',
  ],

  REGISTRY_NOT_FOUND: REGISTRY,
  REGISTRY_RECOVERY_REQUIRED: REGISTRY,
  REGISTRY_CORRUPT: REGISTRY,
  REGISTRY_UNSUPPORTED_VERSION: REGISTRY,
  REGISTRY_PROJECT_MISMATCH: REGISTRY,
  REGISTRY_CONFLICT: ['changed-meanwhile', 'The worktrees changed meanwhile. Check again.'],
  REGISTRY_WORKSPACE_UNAVAILABLE: WORKTREE,
  REGISTRY_WORKSPACE_MISMATCH: WORKTREE,

  GIT_DISABLED: ['not-applicable', 'Git is off for this project.'],
  GIT_POLICY_INVALID: ['repository', 'The Git settings in .nevo/config.yaml are not valid.'],
  GIT_UNAVAILABLE: ['git-unavailable', 'Git did not start or did not answer in time.'],
  NOT_GIT_REPOSITORY: ['git-unavailable', 'The project folder is not a Git repository.'],
  WORKTREE_PATH_CONFLICT: WORKTREE,
  BRANCH_ALREADY_CHECKED_OUT: ['repository', 'The branch is checked out in another worktree.'],
  BRANCH_ALREADY_EXISTS: ['repository', 'The branch already exists.'],
  BASE_REF_NOT_FOUND: ['repository', 'The base branch does not exist.'],
  GIT_BASE_CONFIG_MISSING: ['repository', 'No base branch is set in .nevo/config.yaml.'],
  GIT_OPERATION_UNCERTAIN: INSPECT,
  GIT_OPERATION_FAILED: GIT_FAILED,
  WORKTREE_MEMBERSHIP_MISMATCH: WORKTREE,
  BRANCH_PROTECTED: ['repository', 'The branch is protected against commits.'],
  COMMIT_BLOCKED: ['repository', 'Git cannot commit in this checkout now.'],
  COMMIT_FAILED: GIT_FAILED,
};

const HELD_BY: Readonly<Record<ClaimHolder['kind'], Text>> = {
  create: [
    'held-by-operation',
    'A Specification is being created here. Try again when it is done.',
  ],
  close: ['held-by-operation', 'Another Close uses this checkout or branch. Finish it first.'],
  'document-change': ['held-by-operation', 'A document is being saved. Try again.'],
  'manual-commit': ['held-by-operation', 'A commit is running here. Try again.'],
  'branch-update': ['held-by-operation', 'The branch is being updated. Try again when it is done.'],
  external: ['agent-working', 'An agent is still working.'],
};

/** `details.cause` of `DOCUMENT_COMMITS_PENDING`. */
const DOCUMENTS: Readonly<Record<string, string>> = {
  'commit-pending': 'Document changes are being committed. Try again.',
  'commit-failed': 'A commit of document changes failed. Retry or abandon it.',
  'commit-uncommitted': 'There are uncommitted changes. Commit or discard them.',
  'attempt-commit': 'The commit of an agent failed. Retry it.',
};

/** Undefined for an error that is not a refusal: a defect. */
export function describeCloseRefusal(error: unknown): CloseRefusal | undefined {
  if (error instanceof CloseOperationError) {
    return describeCloseError(error);
  }

  if (error instanceof DocumentError) {
    return {
      code: error.code,
      reason: 'documents-pending',
      message: DOCUMENTS[error.details?.cause ?? ''] ?? error.message,
    };
  }

  if (
    error instanceof GitCapabilityError ||
    error instanceof ProjectControlLockError ||
    error instanceof ProjectHomeError ||
    error instanceof SpecificationError ||
    error instanceof WorkspaceRegistryError
  ) {
    const [reason, message] = TEXTS[error.code];

    return { code: error.code, reason, message, detail: error.message };
  }

  return undefined;
}

function describeCloseError(error: CloseOperationError): CloseRefusal {
  const { code, heldBy, repository, paths, setAside, worktree, unfinishedMerge, notIntegrated } =
    error;
  // The owner of an agent's claim is its Session.
  const blockers =
    heldBy?.kind === 'external'
      ? [
          {
            kind: 'session-turn-running',
            subjectIds: [heldBy.ownerId],
            message: HELD_BY.external[1],
          },
        ]
      : error.blockers;
  const onlyAgents =
    blockers.length > 0 && blockers.every((blocker) => blocker.kind === 'session-turn-running');
  const [reason, text] = onlyAgents
    ? HELD_BY.external
    : code === 'CLOSE_CONFLICT' && heldBy
      ? HELD_BY[heldBy.kind]
      : TEXTS[code];

  return {
    code,
    // A request that names another operation is not a change of the repository.
    reason: code === 'CLOSE_CONFLICT' && error.explained ? 'not-applicable' : reason,
    message: error.explained ? error.message : text,
    ...(error.explained ? {} : { detail: error.message }),
    ...(heldBy ? { heldBy: { kind: heldBy.kind, operationId: heldBy.operationId } } : {}),
    ...(repository.length > 0 ? { repository } : {}),
    ...(blockers.length > 0 ? { blockers } : {}),
    ...(code === 'CLOSE_EXTERNAL_MERGE_MISMATCH' && paths.length > 0 ? { paths } : {}),
    ...(setAside.length > 0 ? { setAsideWork: setAside } : {}),
    ...(worktree ? { worktree } : {}),
    ...(unfinishedMerge ? { unfinishedMerge } : {}),
    ...(notIntegrated ? { notIntegrated } : {}),
  };
}
