import type { BranchRemoteState, BranchUpdateBlocker } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../i18n/message';

/** The state of a checkout whose project has a Git remote. */
export type RemoteState = Extract<BranchRemoteState, { remote: { name: string } }>;

type Blocker = Pick<BranchUpdateBlocker, 'kind' | 'summary' | 'remedy' | 'branch'>;

/**
 * The branch against the branch of the same name on the remote, as the Repository screen's side
 * column says it: one line when both agree, a heading with what waits when they do not.
 */
export interface RemoteRow {
  readonly kind: 'in-sync' | 'to-push' | 'to-pull';
  readonly text: Message;
  /** `publish`: the first push, which the owner confirms. Absent: nothing the caller may do now. */
  readonly action?: 'push' | 'publish' | 'pull' | undefined;
  /** Why the action is not offered now. */
  readonly reason?: Message | string | undefined;
  readonly pushing?: boolean;
}

/** Blockers of a push that hold a pull too: something is using the branch. */
const HOLDS_BRANCH: ReadonlySet<string> = new Set(['agent-turn', 'operation-in-progress']);

function blockedReason(
  blocker: Blocker,
  action: 'push' | 'pull',
  { remote }: RemoteState,
): Message | string {
  switch (blocker.kind) {
    case 'agent-turn':
      return message(`git.remote.${action}AfterAgent`);
    case 'operation-in-progress':
      return message(`git.remote.${action}AfterOperation`);
    case 'branch-protected':
      return message('git.remote.protected', { branch: blocker.branch ?? '' });
    case 'push-target-differs':
      return message('git.remote.pushTargetDiffers', { remote: remote.name });
    case 'integration-target-missing':
      return message('git.remote.pushNeedsIntegration');
    default:
      return `${blocker.summary} ${blocker.remedy}`;
  }
}

/**
 * Nothing for a detached HEAD, for the integration branch itself (its own line says how it stands)
 * and for a branch that diverged (its own panel does).
 */
export function remoteRow(state: RemoteState): RemoteRow | undefined {
  const { branch, blockers, can } = state;
  const remote = state.remote.name;
  if (
    branch === undefined ||
    branch.state === 'diverged' ||
    blockers.some(({ kind }) => kind === 'on-integration-branch')
  ) {
    return undefined;
  }

  if (branch.state === 'in-sync') {
    return { kind: 'in-sync', text: message('git.remote.inSync', { remote }) };
  }

  if (branch.state === 'to-pull') {
    const text = message('git.remote.toPullCount', { count: branch.incoming.total, remote });
    const holder = blockers.find(({ kind }) => HOLDS_BRANCH.has(kind));

    return {
      kind: 'to-pull',
      text,
      ...(!can.pull
        ? {}
        : holder
          ? { reason: blockedReason(holder, 'pull', state) }
          : { action: 'pull' }),
    };
  }

  const { code, records } = branch.outgoing;
  const published = branch.state === 'to-push';
  // Nothing to send, as after a merge when the host deleted the branch.
  if (!published && code + records === 0) {
    return undefined;
  }

  const text =
    code > 0 && records > 0
      ? message('git.remote.toPushBoth', { code, records })
      : code > 0
        ? message('git.remote.toPushCode', { count: code })
        : records > 0
          ? message('git.remote.toPushRecords', { count: records })
          : message('git.remote.remoteOlder', { remote });
  const row = { kind: 'to-push', text } as const;
  if (state.activity === 'pushing') {
    return { ...row, pushing: true };
  }

  return !can.push
    ? row
    : blockers[0]
      ? { ...row, reason: blockedReason(blockers[0], 'push', state) }
      : { ...row, action: published ? 'push' : 'publish' };
}

/** What the last fetch says when it failed; `undefined` when it did not. */
export function fetchFailure(
  state: Pick<RemoteState, 'remote' | 'fetch'>,
): { readonly text: Message; readonly detail?: string | undefined } | undefined {
  const failure = state.fetch?.failure;
  const remote = state.remote.name;

  return failure
    ? {
        text: message(`git.remote.fetchFailed.${failure.kind}`, { remote }),
        detail: failure.detail,
      }
    : undefined;
}

/**
 * The local integration branch against the remote's; nothing when they agree or there is none. Only
 * the project's own branch can be pulled, never one the Specification is pinned to.
 */
export function localIntegration(
  state: Pick<RemoteState, 'remote' | 'integration' | 'can'>,
): { readonly branch: string; readonly text: Message; readonly canPull: boolean } | undefined {
  const { integration, can } = state;
  const local = integration?.local;
  if (integration === undefined || local === undefined || local.ahead + local.behind === 0) {
    return undefined;
  }

  const { branch } = integration;

  return local.ahead > 0
    ? {
        branch,
        text: message('git.remote.localOwnCommits', { branch, remote: state.remote.name }),
        canPull: false,
      }
    : {
        branch,
        text: message('git.remote.localBehind', { branch, count: local.behind }),
        canPull: can.pullIntegration,
      };
}
