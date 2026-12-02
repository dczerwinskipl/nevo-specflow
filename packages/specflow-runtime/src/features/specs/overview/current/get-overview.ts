import type {
  CurrentSpecOverviewItem,
  CurrentSpecSectionId,
  CurrentSpecsOverview,
} from '@nevo/specflow-contracts/specs/overview';

import type { RequestAuthorization } from '../../../auth';
import type { SpecsOverviewRepository } from '../repository/read-repository';
import type { CurrentSpecRecord } from '../repository/model';
import { canViewSpec, filterAuthorizedSpecs } from '../filter-authorized-specs';
import { classifyCurrentSpec } from './classify-spec';
import {
  permittedSessionInput,
  withSessionInput,
  type OverviewSessionInputSource,
} from './session-input';

export interface GetCurrentOverviewDependencies {
  readonly authorization: RequestAuthorization;
  readonly repository: SpecsOverviewRepository;
  readonly sections: readonly CurrentSpecSectionId[];
  readonly projectId?: string | undefined;
  /**
   * The Sessions that wait for the owner's input, per Specification (project mode): part of what
   * its Overview's Requires attention lists, so the row says the same.
   */
  readonly sessionInput?: OverviewSessionInputSource;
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
  const sessionInput = dependencies.sessionInput;
  const composed = sessionInput
    ? await Promise.all(
        visible.map(async (spec) => {
          if (spec.workflow === null) {
            return spec;
          }

          const input = await sessionInput(spec.id);

          return input
            ? withSessionInput(
                spec,
                permittedSessionInput(spec.id, input, dependencies.authorization),
              )
            : spec;
        }),
      )
    : visible;
  const candidates = composed.map(toOverviewItem);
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
  };
}

function toOverviewItem(spec: CurrentSpecRecord): CurrentSpecOverviewItem {
  return {
    id: spec.id,
    title: spec.title,
    ...(spec.key === undefined ? {} : { key: spec.key }),
    ...(spec.pullRequests === undefined ? {} : { pullRequests: [...spec.pullRequests] }),
    ...(spec.tags === undefined ? {} : { tags: [...spec.tags] }),
    updatedAt: spec.updatedAt,
    workflow: spec.workflow === null ? null : structuredClone(spec.workflow),
    ...(spec.attention ? { attention: structuredClone(spec.attention) } : {}),
    ...(spec.unreadable ? { unreadable: { reason: spec.unreadable.reason } } : {}),
    progress: spec.progress,
    classification: classifyCurrentSpec(spec),
    signals: spec.signals?.map((signal) => ({ ...signal })) ?? null,
    currentExecutions:
      spec.currentExecutions?.map((execution) => ({
        ...execution,
        taskIds: [...execution.taskIds],
      })) ?? null,
  };
}
