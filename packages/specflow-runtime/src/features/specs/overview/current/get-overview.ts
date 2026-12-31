import type {
  CurrentSpecOverviewItem,
  CurrentSpecSectionId,
  CurrentSpecsOverview,
} from '@nevo/specflow-contracts/specs/overview';

import type { RequestAuthorization } from '../../../auth';
import type { SpecsOverviewRepository } from '../repository/read-repository';
import type { CurrentSpecRecord } from '../repository/model';
import type { ShowClosing } from '../../closing/closings';
import { canViewSpec, filterAuthorizedSpecs } from '../filter-authorized-specs';
import { classifyCurrentSpec } from './classify-spec';
import {
  composeRowAttention,
  type OverviewRowAttentionLog,
  type OverviewRowAttentionSources,
} from './row-attention';

export interface GetCurrentOverviewDependencies {
  readonly authorization: RequestAuthorization;
  readonly repository: SpecsOverviewRepository;
  readonly sections: readonly CurrentSpecSectionId[];
  readonly projectId?: string | undefined;
  /** A closing as the caller may see it. */
  readonly showClosing?: ShowClosing;
  /**
   * The rest of what a Specification's Overview lists under Requires attention (project mode): the
   * Sessions that wait for the owner's input and the Tasks' interrupted agent attempts, so the row
   * says the same.
   */
  readonly rowAttention?: OverviewRowAttentionSources;
  /** Where a row's failed attention reading is reported. */
  readonly log?: OverviewRowAttentionLog;
}

export async function getCurrentOverview(
  dependencies: GetCurrentOverviewDependencies,
): Promise<CurrentSpecsOverview> {
  const snapshot = await dependencies.repository.readCurrent((specId) =>
    canViewSpec(dependencies.authorization, dependencies.projectId, specId),
  );
  const visible = filterAuthorizedSpecs(
    dependencies.authorization,
    dependencies.projectId,
    snapshot.items,
  );
  const composed = await composeRowAttention(visible, dependencies.rowAttention ?? {}, {
    authorization: dependencies.authorization,
    ...(dependencies.log ? { log: dependencies.log } : {}),
  });
  const candidates = composed.map((spec) => toOverviewItem(spec, dependencies.showClosing));
  // Unknown sources must never disappear merely because a project configured its sections without
  // it.
  const sections: CurrentSpecSectionId[] = [...dependencies.sections];
  if (
    !sections.includes('unknown') &&
    candidates.some((item) => item.classification.section === 'unknown')
  ) {
    sections.push('unknown');
  }

  const items = candidates.filter((item) => sections.includes(item.classification.section));

  return {
    revision: snapshot.revision,
    collection: 'current',
    sections,
    items,
    ...(snapshot.closingsUnreadable ? { closingsUnreadable: true } : {}),
  };
}

function toOverviewItem(
  spec: CurrentSpecRecord,
  showClosing: ShowClosing | undefined,
): CurrentSpecOverviewItem {
  const closing = spec.closing && showClosing?.(spec.closing);

  return {
    id: spec.id,
    title: spec.title,
    ...(spec.key === undefined ? {} : { key: spec.key }),
    ...(spec.pullRequests === undefined ? {} : { pullRequests: [...spec.pullRequests] }),
    ...(spec.tags === undefined ? {} : { tags: [...spec.tags] }),
    ...(spec.updatedAt === undefined ? {} : { updatedAt: spec.updatedAt }),
    ...(closing ? { closing } : {}),
    workflow: spec.workflow === null ? null : structuredClone(spec.workflow),
    ...(spec.attention ? { attention: structuredClone(spec.attention) } : {}),
    ...(spec.unreadable ? { unreadable: { reason: spec.unreadable.reason } } : {}),
    progress: spec.progress,
    classification: classifyCurrentSpec(spec, closing),
    signals: spec.signals?.map((signal) => ({ ...signal })) ?? null,
    currentExecutions:
      spec.currentExecutions?.map((execution) => ({
        ...execution,
        taskIds: [...execution.taskIds],
      })) ?? null,
  };
}
