import type {
  ChangeRequest,
  CiSummary,
  HostingProvider,
  MergeBlocker,
  MergeState,
} from '@nevo/specflow-contracts/specs';
import { message, type Message, type MessageKey } from '../../../../i18n/message';
import type { PullRequestList } from '../../repository/model/model';
import { conflictThereText, type PullIcon, type PullSummary } from '../../repository/model/pulls';
import type { PullFacts } from '../../repository/reads/usePullFacts';
import {
  AGENT_ADDS,
  accountCannotText,
  cannotMergeText,
  contentsText,
  mergeUnknownText,
  withheldText,
} from '../pageTexts';
import { isOffered } from './mergeRequest';
import { allowedWithout, reasonOf } from './mergeTexts';
import { toneOf, type StatusTone } from './StatusLine';

/** One line of the Merge section; `more`: it goes on with the line above it, without an icon. */
export interface MergeRow {
  readonly id: 'state' | 'more' | 'outside' | 'contents';
  /** `ended`: the icon of the pull request. */
  readonly tone: StatusTone | 'none' | 'ended';
  readonly title: Message;
  readonly detail?: Message | readonly Message[] | undefined;
  /** `branch`: the Branch page, which has what to do about it. */
  readonly link?: 'branch' | 'changes' | { readonly onHost: MessageKey } | undefined;
  readonly step?: 'update' | 'ready' | undefined;
}

export interface MergeSection {
  readonly rows: readonly MergeRow[];
  /** The page has the button; `held`: what it would leave out is still read. */
  readonly start: 'ready' | 'held' | undefined;
}

export interface MergeSubject {
  readonly pull: ChangeRequest;
  readonly provider: HostingProvider;
  readonly facts: PullFacts;
  readonly can: PullRequestList['can'];
  /** What the host says is of before, because of a read that failed. */
  readonly isOld: boolean;
  /** Update branch merges `base`: it helps only with that one. */
  readonly canUpdate: boolean;
  /** How one that is not open ended. */
  readonly ended: Message;
}

const lineOf = (icon: PullIcon): MergeRow['tone'] => (icon === 'state' ? 'ended' : toneOf(icon));

const summaryRow = ({ icon, first }: PullSummary): MergeRow => ({
  id: 'state',
  tone: lineOf(icon),
  title: first,
});

/** How many commits it has, with the way to their changes. */
function contentsOf({ pull, provider, facts }: MergeSubject): readonly MergeRow[] {
  return pull.commits === undefined
    ? []
    : [
        {
          id: 'contents',
          tone: 'commits',
          title: contentsText(pull.state, pull.commits, provider),
          link: facts.canViewChanges ? 'changes' : undefined,
        },
      ];
}

/** What a merge does not take. Amber only where a merge can be started: else nothing is asked yet. */
function outsideOf({ pull, facts }: MergeSubject, canStart: boolean): readonly MergeRow[] {
  const { leftOut, isAgentWorking } = facts;
  const detail = isAgentWorking ? AGENT_ADDS : undefined;
  if (leftOut === undefined || (leftOut === 'unknown' && pull.state !== 'open')) {
    return [];
  }

  return [
    leftOut === 'unknown'
      ? {
          id: 'outside',
          tone: 'info',
          title: message('git.changeRequests.mergeDialog.leftOutUnknown', { base: pull.base }),
          detail,
        }
      : {
          id: 'outside',
          tone: canStart && leftOut.icon === 'attention' ? 'attention' : 'info',
          title: leftOut.first,
          detail,
          link: 'branch',
        },
  ];
}

const unsettledRow = ({ unsettled }: PullFacts): readonly MergeRow[] =>
  unsettled ? [{ id: 'outside', tone: 'info', title: unsettled, link: 'branch' }] : [];

/** The conflict first: an update can change everything else that is missing. */
const conflictFirst = (blockers: readonly MergeBlocker[]) =>
  [...blockers].sort((a, b) => Number(b.kind === 'conflict') - Number(a.kind === 'conflict'));

/** The conflict that only the host still has. */
const conflictHereRow = ({ pull, provider, facts }: MergeSubject): MergeRow => ({
  id: 'state',
  tone: 'info',
  title: conflictThereText(pull, provider),
  ...(facts.conflictHere === 'merging'
    ? { detail: message('git.operation.merge'), link: 'branch' as const }
    : {}),
});

/** What is missing for the merge, each with what helps; one update answers all it can. */
function reasonsOf(
  subject: MergeSubject,
  blockers: readonly MergeBlocker[],
  /** Above them another line says that it cannot be merged. */
  isAfterState: boolean,
): readonly MergeRow[] {
  const { pull, provider, facts, can, canUpdate } = subject;
  let isUpdateOffered = !canUpdate || facts.conflictHere !== undefined;

  return conflictFirst(blockers).map((blocker, index) => {
    const isFirst = index === 0 && !isAfterState;
    if (blocker.kind === 'conflict' && facts.conflictHere) {
      return { ...conflictHereRow(subject), ...(isFirst ? {} : { id: 'more', tone: 'none' }) };
    }

    const { tone, title, detail, remedy } = reasonOf(blocker, pull.base, provider.name);
    const isUpdate = remedy === 'update' && !isUpdateOffered;
    isUpdateOffered ||= isUpdate;

    return {
      id: isFirst ? 'state' : 'more',
      tone: isFirst ? tone : 'none',
      title: isFirst ? cannotMergeText(blocker.kind, { base: pull.base, provider }) : title,
      detail:
        remedy !== 'ready' || can.push
          ? detail
          : (withheldText(can.withheld) ?? message('git.changeRequests.ready.noPermission')),
      link: typeof remedy === 'object' ? remedy : undefined,
      step: isUpdate ? 'update' : remedy === 'ready' && can.push ? 'ready' : undefined,
    };
  });
}

type HostState = Exclude<MergeState['state'], 'ready' | 'allowed-without-ci' | 'blocked'>;

/** The host says neither that it would merge it nor only what is missing. */
function hostRow(
  state: HostState,
  { position, account, blockers }: MergeState,
  provider: HostingProvider,
  ci: CiSummary | undefined,
): MergeRow {
  switch (state) {
    case 'checking':
      return {
        id: 'state',
        tone: 'busy',
        title: message('git.changeRequests.merge.checking', { provider: provider.name }),
      };
    case 'queued':
      return {
        id: 'state',
        tone: 'waits',
        title: message('git.changeRequests.headline.queued'),
        detail:
          position === undefined
            ? undefined
            : message('git.changeRequests.merge.position', { position }),
      };
    case 'auto':
      return {
        id: 'state',
        tone: 'waits',
        title: message('git.changeRequests.merge.auto'),
        // With other things missing, CI alone would not be enough.
        detail:
          blockers.length > 0 || ci?.result === 'passed'
            ? undefined
            : message('git.changeRequests.merge.autoAfterCi', { provider: provider.name }),
      };
    case 'not-permitted':
      return { id: 'state', tone: 'info', title: accountCannotText(account, provider) };
    case 'stacked':
      return {
        id: 'state',
        tone: 'info',
        title: message('git.changeRequests.merge.stacked'),
        detail: message(`git.changeRequests.merge.stackedMerge.${provider.id}`),
        link: { onHost: 'git.changeRequests.merge.viewStack' },
      };
  }
}

/** Without a word of the host about the merge itself: what CI and the draft tell of it. */
function withoutMergeState(subject: MergeSubject): readonly MergeRow[] {
  const { pull, provider } = subject;
  const { ci, draft, base } = pull;
  const draftReason = draft ? [{ kind: 'draft' as const }] : [];

  return ci?.required && ci.result !== 'passed' && ci.result !== 'none'
    ? [
        {
          id: 'state',
          tone: ci.result === 'failed' ? 'attention' : 'waits',
          title: cannotMergeText(`ci-${ci.result}`, { base, provider }),
        },
        ...reasonsOf(subject, draftReason, true),
      ]
    : draft
      ? reasonsOf(subject, draftReason, false)
      : [{ id: 'state', tone: 'info', title: mergeUnknownText(provider) }];
}

/** That the host would merge it, and where its "yes" is not the whole answer. */
function readyRow({ pull, provider, facts }: MergeSubject, merge: MergeState): MergeRow {
  return merge.state === 'allowed-without-ci'
    ? {
        id: 'state',
        ...allowedWithout(merge.ci, pull.ci),
        title: message('git.changeRequests.merge.allowed', { provider: provider.name }),
      }
    : summaryRow(
        facts.readiness ?? {
          icon: 'passed',
          first: message('git.page.pulls.readyThere', { provider: provider.name }),
        },
      );
}

/**
 * What the Merge section says, in its order: first what somebody has to know before a merge, or why
 * there is none and what helps, then what the pull request has. It repeats what the Runtime and the
 * rules of the Branch page found, and decides nothing itself.
 */
export function mergeSection(subject: MergeSubject): MergeSection {
  const { pull, provider, facts, can, isOld } = subject;
  const { merge } = pull;
  const contents = contentsOf(subject);
  const outside = outsideOf(subject, false);
  if (pull.state !== 'open') {
    return {
      rows: [{ id: 'state', tone: 'ended', title: subject.ended }, ...contents, ...outside],
      start: undefined,
    };
  }

  if (isOld) {
    return {
      rows: [{ id: 'state', tone: 'info', title: mergeUnknownText(provider) }, ...contents],
      start: undefined,
    };
  }

  // Nothing of it, also not how many commits it has, is about what is there now.
  if (facts.outdated) {
    const row = summaryRow(facts.outdated);
    // The Branch page can fetch, and shows what the remote has.
    const state = facts.outdated.icon === 'reading' ? row : { ...row, link: 'branch' as const };

    return { rows: [state, ...outside], start: undefined };
  }

  if (merge && isOffered(pull) && can.merge) {
    const leftOut = outsideOf(subject, true);
    const leavesOut = leftOut.length > 0 ? leftOut : unsettledRow(facts);
    const ready = readyRow(subject, merge);

    return facts.isReading
      ? {
          rows: [
            {
              id: 'state',
              tone: 'busy',
              title: message(`git.page.pulls.reading.${provider.term}`),
            },
            ...contents,
          ],
          start: 'held',
        }
      : {
          rows: [
            ...leavesOut,
            // Also when it has everything, there can be more.
            leavesOut.length === 0 && facts.isAgentWorking
              ? { ...ready, detail: ready.detail ? [ready.detail, AGENT_ADDS].flat() : AGENT_ADDS }
              : ready,
            ...contents,
          ],
          start: 'ready',
        };
  }

  const reasons: readonly MergeRow[] = !merge
    ? withoutMergeState(subject)
    : merge.state === 'ready' || merge.state === 'allowed-without-ci'
      ? [
          {
            id: 'state',
            tone: 'info',
            title:
              withheldText(can.withheld) ??
              cannotMergeText('no-permission', { base: pull.base, provider }),
          },
        ]
      : merge.state === 'blocked'
        ? merge.blockers.length > 0
          ? reasonsOf(subject, merge.blockers, false)
          : [
              {
                id: 'state',
                tone: 'attention',
                title: message('git.changeRequests.merge.blocked'),
              },
            ]
        : [
            hostRow(merge.state, merge, provider, pull.ci),
            ...reasonsOf(subject, merge.blockers, true),
          ];

  return { rows: [...reasons, ...contents, ...outside], start: undefined };
}
