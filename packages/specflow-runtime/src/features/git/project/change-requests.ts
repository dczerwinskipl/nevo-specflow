import type { ProjectChangeRequest, ProjectChangeRequests } from '@nevo/specflow-contracts/specs';
import type { ProjectBranchHeads } from '@nevo/specflow-engine';

import type { HostedMerges, HostedOpenChange } from '../hosting/port';
import type { HostingRead } from '../hosting/reads';
import type { ChangeRequestHost, ChangeRequestSource } from '../hosting/source';
import { plainLine } from '../hosting/untrusted';
import { mergesOf } from './merges';
import type { ProjectRepositoryReads } from './reads';

const NAME_MAX = 255;

/** What the Git host knows of the project, joined with the local branches. */
export async function readProjectChangeRequests(
  source: ChangeRequestSource,
  reads: ProjectRepositoryReads,
): Promise<ProjectChangeRequests> {
  const host = await source.host();
  if (host.status !== 'ready') {
    const { status: reason, provider } = host;

    return { status: 'unavailable', reason, ...(provider ? { provider } : {}) };
  }

  const heads = await reads.heads();
  const { integration } = heads;
  const [project, merged] = await Promise.all([
    host.project(integration?.branch),
    mergedInto(host, heads),
  ]);
  const { changes = [], more, fork, integration: tip } = project.value ?? {};

  return {
    status: 'available',
    provider: host.provider,
    ...stateOf(project),
    ...(fork ? { fork } : {}),
    ...(integration && tip ? { integration: { branch: integration.branch, ...tip } } : {}),
    changeRequests: changes.map((change) => shownOpenChange(change, heads, project)),
    ...(more ? { more } : {}),
    merges: {
      ...stateOf(merged),
      // The change requests of a fork are in the original repository, which nobody asked: not finding
      // one says nothing.
      branches: (await mergesOf(heads, merged.value, reads)).map((branch) =>
        branch.state === 'not-merged' && fork !== false ? { ...branch, state: 'unknown' } : branch,
      ),
    },
  };
}

function mergedInto(
  host: ChangeRequestHost,
  { integration, branches }: ProjectBranchHeads,
): Promise<HostingRead<HostedMerges>> {
  const names = branches.map(({ name }) => name).filter((name) => name !== integration?.branch);

  return integration && names.length > 0 ? host.merged(names) : Promise.resolve({});
}

const stateOf = ({ readAt, failure }: HostingRead<unknown>) => ({
  ...(readAt !== undefined ? { readAt } : {}),
  ...(failure !== undefined ? { failure } : {}),
});

function shownOpenChange(
  { branch, base, fork, merge, ...change }: HostedOpenChange,
  { integration, branches }: ProjectBranchHeads,
  { failure }: HostingRead<unknown>,
): ProjectChangeRequest {
  return {
    ...change,
    branch: plainLine(branch, NAME_MAX),
    ...(fork ? { fork } : {}),
    ...(!fork && branches.some(({ name }) => name === branch) ? { localBranch: branch } : {}),
    base: plainLine(base, NAME_MAX),
    ...(base === integration?.branch ? { intoIntegration: true } : {}),
    // An old "allowed" must not look like one of now.
    ...(failure === undefined ? { merge } : {}),
  };
}
