import type { PublicClosing } from '@nevo/specflow-engine';
import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import type { ClosingObstacleSchema, SpecificationClosing } from '@nevo/specflow-contracts/specs';
import type { Static } from 'typebox';

import type { RequestAuthorization } from '../../auth';

/**
 * A closing for anybody who may see the Specification: without the files and texts of a standing.
 * `isInterrupted`: nobody recorded why the removal of its worktree stopped.
 */
export function shownClosing(
  { operationId, step, isCancelling, startedAt, closedAt, ...closing }: PublicClosing,
  {
    seesRepository,
    isInterrupted = false,
    failedAt,
  }: {
    readonly seesRepository: boolean;
    readonly isInterrupted?: boolean;
    readonly failedAt?: string;
  },
): SpecificationClosing {
  const { changeRequest, branchRequest, standing, firstCheckUntil, removal } = closing;
  const cleanup = removal?.reason ?? (isInterrupted ? 'interrupted' : undefined);

  return {
    operationId,
    step,
    ...(isCancelling ? { cancelling: true as const } : {}),
    startedAt,
    ...(closedAt !== undefined ? { closedAt } : {}),
    ...(changeRequest !== undefined && seesRepository
      ? { changeRequest: { number: changeRequest.number, url: changeRequest.url } }
      : {}),
    ...(branchRequest !== undefined && seesRepository
      ? { branchChangeRequest: branchRequest }
      : {}),
    ...(standing !== undefined ? { standing: shownStanding(standing) } : {}),
    ...(firstCheckUntil !== undefined ? { firstCheckUntil } : {}),
    ...(cleanup !== undefined ? { cleanup } : {}),
    ...(failedAt !== undefined ? { failedAt } : {}),
  };
}

function shownStanding({
  kind,
  at,
  reason,
  count,
  retryAt,
  failedLooks,
}: NonNullable<PublicClosing['standing']>): NonNullable<SpecificationClosing['standing']> {
  return {
    kind,
    at,
    ...(reason !== undefined ? { reason } : {}),
    ...(count !== undefined ? { count } : {}),
    ...(retryAt !== undefined ? { retryAt } : {}),
    ...(failedLooks !== undefined ? { failedLooks } : {}),
  };
}

/** What {@link shownClosing} leaves out of its standing, for a person who may close. */
export function obstacleOf({
  standing,
}: PublicClosing): Static<typeof ClosingObstacleSchema> | undefined {
  const { paths, detail } = standing ?? {};

  return paths === undefined && detail === undefined
    ? undefined
    : {
        ...(paths !== undefined ? { paths: [...paths] } : {}),
        ...(detail !== undefined ? { output: detail } : {}),
      };
}

/** The pull request is told to whoever may see the pull requests of the project. */
export function seesRepository(
  authz: RequestAuthorization,
  projectId: string | undefined,
): boolean {
  return authz.can({
    resource: RepositoryCapabilities,
    capability: RepositoryCapabilities.capabilities.View,
    scope: projectId === undefined ? {} : { projectId },
  });
}

/** The looks without an answer after which it is no pause of the host any more. */
const SILENT_LOOKS = 3;

/** How long a merge may need to be seen in the integration branch; the Engine waits as long. */
const MERGE_ARRIVES_MS = 10 * 60_000;

/** Whether a Specification that is not closed yet goes on only after somebody did something. */
export function needsSomebody({ standing, failedAt, cancelling }: SpecificationClosing): boolean {
  if (failedAt !== undefined || (standing?.failedLooks ?? 0) >= SILENT_LOOKS) {
    return true;
  }

  // It keeps what it waited for before; only what a cancel waits for too is about now.
  if (cancelling) {
    return (
      standing?.kind === 'not-fetched' ||
      standing?.kind === 'signed-out' ||
      standing?.kind === 'no-access' ||
      standing?.kind === 'git-failed'
    );
  }

  switch (standing?.kind) {
    case undefined:
    case 'ci-running':
    case 'host-silent':
      return false;
    case 'merge-not-in-main':
      return Date.now() - Date.parse(standing.at) >= MERGE_ARRIVES_MS;
    default:
      return true;
  }
}
