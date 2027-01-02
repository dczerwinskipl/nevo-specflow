import type {
  ArchivedSpecOverviewItem,
  ArchiveSpecsOverview,
} from '@nevo/specflow-contracts/specs/overview';

import type { RequestAuthorization } from '../../../auth';
import type { ArchivedSpecRecord } from '../repository/model';
import type { ShowClosing } from '../../closing/closings';
import { canViewSpec, filterAuthorizedSpecs } from '../filter-authorized-specs';
import type { SpecsOverviewRepository } from '../repository/read-repository';

export interface GetArchiveOverviewDependencies {
  readonly authorization: RequestAuthorization;
  readonly repository: SpecsOverviewRepository;
  readonly projectId?: string | undefined;
  /** A closing as the caller may see it. */
  readonly showClosing?: ShowClosing;
  /** Whether the pull requests are told to the caller. */
  readonly seesRepository: boolean;
}

export async function getArchiveOverview(
  dependencies: GetArchiveOverviewDependencies,
): Promise<ArchiveSpecsOverview> {
  const snapshot = await dependencies.repository.readArchive((specId) =>
    canViewSpec(dependencies.authorization, dependencies.projectId, specId),
  );
  const items = filterAuthorizedSpecs(
    dependencies.authorization,
    dependencies.projectId,
    snapshot.items,
  ).map((spec) => toOverviewItem(spec, dependencies));

  return {
    revision: snapshot.revision,
    collection: 'archive',
    items,
    ...(snapshot.closingsUnreadable ? { closingsUnreadable: true } : {}),
  };
}

function toOverviewItem(
  spec: ArchivedSpecRecord,
  { showClosing, seesRepository }: GetArchiveOverviewDependencies,
): ArchivedSpecOverviewItem {
  return {
    id: spec.id,
    title: spec.title,
    ...(spec.key === undefined ? {} : { key: spec.key }),
    ...(spec.pullRequests !== undefined && seesRepository
      ? { pullRequests: [...spec.pullRequests] }
      : {}),
    ...(spec.tags === undefined ? {} : { tags: [...spec.tags] }),
    ...(spec.updatedAt === undefined ? {} : { updatedAt: spec.updatedAt }),
    ...(spec.closing && showClosing ? { closing: showClosing(spec.closing) } : {}),
    progress: spec.progress,
    ...(spec.completedAt === undefined ? {} : { completedAt: spec.completedAt }),
    ...(spec.archivedAt === undefined ? {} : { archivedAt: spec.archivedAt }),
    ...(spec.unreadable ? { unreadable: { reason: spec.unreadable.reason } } : {}),
  };
}
