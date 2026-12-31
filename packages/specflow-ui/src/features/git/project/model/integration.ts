import type {
  CiSummary,
  ProjectChangeRequests,
  ProjectRepository,
} from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../../i18n/message';

type Integration = NonNullable<ProjectRepository['integration']>;

/** The local integration branch against the remote's. */
export type IntegrationStand =
  /** `text`: there is nothing to compare it with. */
  | { readonly kind: 'apart'; readonly text: Message }
  | { readonly kind: 'level' }
  | { readonly kind: 'behind'; readonly behind: number }
  | { readonly kind: 'own-commits'; readonly behind: number; readonly ahead: number };

export function integrationStand({
  remote,
  integration,
}: Pick<ProjectRepository, 'remote' | 'integration'>): IntegrationStand {
  if (!integration) {
    return { kind: 'apart', text: message('git.page.noTarget') };
  }

  const { branch, head, comparison } = integration;
  if (!remote) {
    return { kind: 'apart', text: message('git.project.main.noRemote') };
  }

  if (!comparison) {
    return {
      kind: 'apart',
      text:
        head === undefined
          ? message('git.project.main.notHere', { branch })
          : message('git.project.main.notOnRemote', { branch, remote: remote.name }),
    };
  }

  const { ahead, behind } = comparison;

  return ahead > 0
    ? { kind: 'own-commits', behind, ahead }
    : behind > 0
      ? { kind: 'behind', behind }
      : { kind: 'level' };
}

/** What CI says of the integration branch, with the state its icon shows. */
export interface IntegrationCi {
  readonly state: CiSummary['result'];
  readonly text: Message;
}

/**
 * CI of the integration branch at the host, of the commit that the page shows it at: of another one it
 * says nothing. Every check counts, and one of another service may never end, so the numbers are said
 * until all of them passed. A commit without a check may never get one, where CI runs only on pull
 * requests, so nothing is said of it.
 */
export function integrationCi(
  integration: Integration | undefined,
  host: ProjectChangeRequests | undefined,
): IntegrationCi | undefined {
  const read = host?.status === 'available' ? host.integration : undefined;
  if (
    !read ||
    read.branch !== integration?.branch ||
    read.headCommit !== integration.remote?.head
  ) {
    return undefined;
  }

  if (!read.ci) {
    return { state: 'none', text: message('git.project.ci.unread') };
  }

  const { result, passed, total } = read.ci;
  switch (result) {
    case 'none':
    case 'not-started':
      return undefined;
    case 'passed':
      return { state: result, text: message('git.changeRequests.result.passed') };
    case 'failed':
    case 'running':
      return { state: result, text: message(`git.project.ci.${result}`, { passed, total }) };
    case 'waiting':
      return {
        state: result,
        text: message('git.project.ci.waiting', { passed, total, count: total - passed }),
      };
  }
}
