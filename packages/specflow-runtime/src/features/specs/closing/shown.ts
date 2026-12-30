import type { PublicClosing } from '@nevo/specflow-engine';
import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import type { ClosingObstacleSchema, SpecificationClosing } from '@nevo/specflow-contracts/specs';
import type { Static } from 'typebox';

import type { RequestAuthorization } from '../../auth';
import { needsDecision } from './loop';

/** A closing for anybody who may see the Specification: without the files and texts of a standing. */
export function shownClosing(
  { operationId, step, isCancelling, startedAt, closedAt, ...closing }: PublicClosing,
  { seesRepository, failedAt }: { readonly seesRepository: boolean; readonly failedAt?: string },
): SpecificationClosing {
  const { changeRequest, standing, removal } = closing;

  return {
    operationId,
    step,
    ...(isCancelling ? { cancelling: true as const } : {}),
    startedAt,
    ...(closedAt !== undefined ? { closedAt } : {}),
    ...(changeRequest !== undefined && seesRepository
      ? { changeRequest: { number: changeRequest.number, url: changeRequest.url } }
      : {}),
    ...(standing !== undefined ? { standing: shownStanding(standing) } : {}),
    ...(removal?.reason !== undefined ? { cleanup: removal.reason } : {}),
    ...(failedAt !== undefined ? { failedAt } : {}),
  };
}

function shownStanding({
  paths: _paths,
  detail: _detail,
  ...standing
}: NonNullable<PublicClosing['standing']>): NonNullable<SpecificationClosing['standing']> {
  return standing;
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

/** Whether it goes on only after somebody did something. */
export function needsSomebody(closing: PublicClosing): boolean {
  const { standing } = closing;
  if (standing === undefined) {
    return needsDecision(closing);
  }

  return (
    (standing.kind !== 'ci-running' && standing.kind !== 'host-silent') ||
    (standing.failedLooks ?? 0) >= SILENT_LOOKS
  );
}
