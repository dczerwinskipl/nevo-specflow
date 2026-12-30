import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../../i18n/message';
import { stateText } from '../../change-requests/changeRequestView';
import type { Selection } from '../address';
import { openPullOf, type PullRequestList, type RepositoryModel } from './model';

/** What is asked about the version the host has, and when it was read. */
export interface PullContext {
  readonly list: Pick<PullRequestList, 'provider' | 'integration' | 'failure' | 'can' | 'readAt'>;
  readonly now: number;
  readonly locale: string;
  /**
   * After a push of this page: `reading` while the host is asked for the pushed commit, `failed` when
   * it did not say it.
   */
  readonly pushed?: 'reading' | 'failed' | undefined;
}

export interface LeftOut {
  readonly lead: Message;
  readonly parts: readonly { readonly text: Message; readonly show: Selection }[];
  /** Nothing but SpecFlow's own files. */
  readonly isOnlyRecords: boolean;
}

export type HostState =
  | { readonly kind: 'reading'; readonly text: Message }
  | {
      /**
       * `ready` alone is green: the host would merge, and what it has is everything there is.
       * `headline`: the host's own state with its own icon.
       */
      readonly kind: 'ready' | 'ready-there' | 'old' | 'conflict' | 'conflict-there' | 'headline';
      readonly text: Message;
    };

export interface PullFacts {
  /** What prevents a merge comes before what a merge would leave out. */
  readonly isBlocked: boolean;
  readonly state: HostState | undefined;
  readonly leftOut: LeftOut | undefined;
}

/** What is on this branch or on the disk and not in the pull request. */
function leftOutOf(model: RepositoryModel, pull: ChangeRequest): LeftOut | undefined {
  const { unpushed, files } = model;
  const only = unpushed.total === 1 ? unpushed.first[0] : undefined;
  const parts: LeftOut['parts'] = [
    ...(unpushed.total > 0
      ? [
          {
            text: message('git.page.pulls.unpushedCommits', { count: unpushed.total }),
            show: only
              ? ({ show: 'commit', item: only.sha } as const)
              : ({ show: 'unpushed' } as const),
          },
        ]
      : []),
    ...(files.length > 0
      ? [
          {
            text: message('git.page.pulls.uncommittedFiles', { count: files.length }),
            show: { show: 'uncommitted', item: files[0]!.path } as const,
          },
        ]
      : []),
  ];
  if (parts.length === 0) {
    return undefined;
  }

  return {
    lead:
      pull.state === 'open'
        ? message('git.page.pulls.leavesOut')
        : message('git.page.pulls.leftOutside', {
            reference: pull.reference,
            // Two kinds of things are always "they".
            count: parts.length > 1 ? 2 : unpushed.total || files.length,
          }),
    parts,
    isOnlyRecords:
      files.length === 0 &&
      unpushed.first.length === unpushed.total &&
      unpushed.first.every(({ recordsOnly }) => recordsOnly === true),
  };
}

function hostState(
  model: RepositoryModel,
  pull: ChangeRequest,
  { list, now, locale, pushed }: PullContext,
  isPartial: boolean,
): HostState | undefined {
  const { provider } = list;
  const isPushedVersion = model.head !== undefined && pull.headCommit === model.head;
  const base = pull.base;
  // The host answers about the version before the push for some seconds: nothing it says of its
  // checks and conflicts is about the commits that were just sent.
  if (pushed && !isPushedVersion) {
    return pushed === 'reading'
      ? { kind: 'reading', text: message('git.page.pulls.reading') }
      : { kind: 'old', text: message('git.page.pulls.beforePush') };
  }

  const text = stateText(
    { changeRequest: pull, provider, integration: list.integration },
    now,
    locale,
  );
  if (pull.headline === 'conflict') {
    // Solved here, and the host does not know it yet.
    return model.incoming.total === 0 && model.unpushed.total > 0 && base === model.target
      ? {
          kind: 'conflict-there',
          text: message('git.page.pulls.conflictThere', { base, provider: provider.name }),
        }
      : { kind: 'conflict', text: message('git.page.pulls.conflict', { base }) };
  }

  if (pull.headline === 'ready') {
    return !isPartial && isPushedVersion && !list.failure && list.can.merge
      ? { kind: 'ready', text: message('git.page.pulls.ready') }
      : {
          kind: 'ready-there',
          text: message('git.page.pulls.readyThere', { provider: provider.name }),
        };
  }

  return pull.headline || pull.draft ? { kind: 'headline', text } : undefined;
}

/** What the page says of the newest pull request, under its row. */
export function pullFacts(
  model: RepositoryModel,
  pull: ChangeRequest,
  context: PullContext,
): PullFacts {
  const leftOut = context.pushed ? undefined : leftOutOf(model, pull);
  const state =
    pull === openPullOf(model) ? hostState(model, pull, context, leftOut !== undefined) : undefined;

  return { isBlocked: state?.kind === 'conflict', state, leftOut };
}

/** The branch is at the host in the version of the pull request, or the push is not one of this page. */
export const isPushRead = (model: RepositoryModel): boolean => {
  const pull = openPullOf(model);

  return !pull?.headCommit || pull.headCommit === model.head;
};
