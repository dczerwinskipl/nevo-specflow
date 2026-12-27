import { useId, type ReactNode } from 'react';
import { Button, Icon, Spinner, type IconGlyph } from '@nevo/ui';
import type {
  ChangeRequest,
  CiSummary,
  HostingProvider,
  MergeBlocker,
  MergeState,
} from '@nevo/specflow-contracts/specs';
import { GitPullRequestDraft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { message, useMessage, type Message, type MessageKey } from '../../../i18n/message';
import { TextAction } from '../../../shared/actions';
import { ExternalLink } from './ExternalLink';

const TONES = {
  success: ['circle-check', 'text-status-success'],
  attention: ['triangle-alert', 'text-status-attention'],
  info: ['info', 'text-content-muted'],
  waits: ['clock', 'text-content-muted'],
  draft: [GitPullRequestDraft, 'text-content-muted'],
} as const satisfies Record<string, readonly [IconGlyph, string]>;

/** `update`: Update branch, on the Repository page; else a link to the host with this text. */
type Action = 'update' | { readonly link: MessageKey };

interface Fact {
  readonly tone: keyof typeof TONES | 'busy';
  readonly title: Message;
  readonly detail?: Message | undefined;
  readonly action?: Action;
  /** What is missing for the merge, a line each. */
  readonly missing?: readonly MergeBlocker[];
}

/** One reason of the host against the merge, as the line itself or one of several under it. */
function reasonOf(blocker: MergeBlocker, base: string, provider: string): Fact {
  switch (blocker.kind) {
    case 'draft':
      return { tone: 'draft', title: message('git.changeRequests.draft') };
    case 'conflict':
      return {
        tone: 'attention',
        title: message('git.changeRequests.headline.conflict', { base }),
        action: 'update',
      };
    case 'changes-requested':
      return {
        tone: 'attention',
        title: message('git.changeRequests.headline.changes-requested'),
        action: { link: 'git.changeRequests.merge.viewReview' },
      };
    case 'behind':
      return {
        tone: 'attention',
        title: message('git.changeRequests.merge.behind', { base }),
        detail: message('git.changeRequests.merge.behindRule', { provider }),
        action: 'update',
      };
    case 'review':
      return {
        tone: 'waits',
        title: message('git.changeRequests.headline.review'),
        detail:
          blocker.approvals &&
          message('git.changeRequests.merge.approvals', {
            given: blocker.approvals.given,
            count: blocker.approvals.required,
          }),
      };
    case 'conversations':
      return {
        tone: 'attention',
        title: message('git.changeRequests.merge.conversations', { count: blocker.unresolved }),
        action: { link: 'git.changeRequests.merge.viewConversations' },
      };
    case 'other':
      return {
        tone: 'attention',
        title: message('git.changeRequests.headline.blocked', { provider }),
        action: { link: 'git.changeRequests.merge.view' },
      };
  }
}

/**
 * Why the host's "yes" is not the whole answer. When the result above says that CI passed, it is of
 * the checks that count: what is missing is an optional one, or, where none is required, any.
 */
function ciMissing(missing: MergeState['ci'], ci: CiSummary | undefined): Message {
  if (missing === undefined || ci?.result !== 'passed') {
    return message(`git.changeRequests.merge.allowedCi.${missing ?? 'unknown'}`);
  }

  return message(
    missing === 'failed'
      ? 'git.changeRequests.merge.allowedCi.optionalFailed'
      : ci.required
        ? 'git.changeRequests.merge.allowedCi.optionalUnfinished'
        : 'git.changeRequests.merge.allowedCi.someUnfinished',
  );
}

function factOf(
  { state, ci, blockers, base, position, account }: MergeState,
  { id, name: provider }: HostingProvider,
  result: CiSummary | undefined,
): Fact {
  switch (state) {
    case 'ready':
      return { tone: 'success', title: message('git.changeRequests.headline.ready') };
    case 'allowed-without-ci':
      return {
        tone: ci === 'failed' ? 'attention' : 'info',
        title: message('git.changeRequests.merge.allowed', { provider }),
        detail: ciMissing(ci, result),
      };
    case 'blocked': {
      const [first] = blockers;

      return first && blockers.length === 1
        ? reasonOf(first, base, provider)
        : {
            tone: 'attention',
            title: message('git.changeRequests.merge.blocked'),
            missing: blockers,
          };
    }

    case 'checking':
      return {
        tone: 'busy',
        title: message('git.changeRequests.merge.checking', { provider }),
        missing: blockers,
      };
    case 'queued':
      return {
        tone: 'waits',
        title: message('git.changeRequests.headline.queued'),
        detail:
          position === undefined
            ? undefined
            : message('git.changeRequests.merge.position', { position }),
        missing: blockers,
      };
    case 'auto':
      return {
        tone: 'waits',
        title: message('git.changeRequests.merge.auto'),
        // With other things missing, CI alone would not be enough.
        detail:
          blockers.length > 0 || result?.result === 'passed'
            ? undefined
            : message('git.changeRequests.merge.autoAfterCi', { provider }),
        missing: blockers,
      };
    case 'not-permitted':
      return {
        tone: 'info',
        title:
          account === undefined
            ? message('git.changeRequests.merge.notPermittedUnnamed')
            : message('git.changeRequests.merge.notPermitted', { account }),
        missing: blockers,
      };
    case 'stacked':
      return {
        tone: 'info',
        title: message('git.changeRequests.merge.stacked'),
        detail: message(`git.changeRequests.merge.stackedMerge.${id}`),
        action: { link: 'git.changeRequests.merge.viewStack' },
        missing: blockers,
      };
  }
}

/**
 * Whether the Git host would merge the pull request now, or what is missing: one line in the band
 * with the result of CI. It repeats what the Runtime read (ADR 0048) and decides nothing itself.
 */
export function MergeLine({
  provider,
  changeRequest: { url, ci },
  merge,
  note,
  onUpdateBranch,
}: {
  readonly provider: HostingProvider;
  readonly changeRequest: ChangeRequest;
  readonly merge: MergeState;
  /** Said under a line that has nothing else to say. */
  readonly note?: string | undefined;
  /** Absent where an update of the branch does not help: it merges another branch than `base`. */
  readonly onUpdateBranch: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const titleId = useId();
  const { tone, title, detail, action, missing } = factOf(merge, provider, ci);
  const link = (key: MessageKey, about: Message) => (
    <ExternalLink href={url} about={say(about)}>
      {String(t(key))}
    </ExternalLink>
  );
  const end: ReactNode =
    action === undefined ? null : action !== 'update' ? (
      link(action.link, title)
    ) : onUpdateBranch ? (
      <Button variant="secondary" onClick={onUpdateBranch}>
        {t('git.branchUpdate.update')}
      </Button>
    ) : null;
  const reasons = missing?.map((blocker) => ({
    kind: blocker.kind,
    ...reasonOf(blocker, merge.base, provider.name),
  }));
  // One update of the branch answers a conflict and a branch that is behind.
  const updates = reasons?.find((reason) => reason.action === 'update');
  const under = detail ? say(detail) : note;

  return (
    <div className="grid min-w-0 gap-2" data-merge-state={merge.state}>
      {/* The icon stays beside the title when a button makes the line taller. */}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3 text-body-sm text-content-secondary">
        <div className="flex min-w-0 flex-1 basis-40 items-start gap-2">
          <span className="flex h-[1lh] shrink-0 items-center text-label-md">
            {tone === 'busy' ? (
              <Spinner size="sm" />
            ) : (
              <Icon name={TONES[tone][0]} size="sm" className={TONES[tone][1]} aria-hidden="true" />
            )}
          </span>
          <div className="grid min-w-0 gap-1" role="status">
            <div
              id={titleId}
              className="text-label-md text-content-primary [overflow-wrap:anywhere]"
            >
              {say(title)}
            </div>
            {under ? <div>{under}</div> : null}
          </div>
        </div>
        {end ? <div className="flex">{end}</div> : null}
      </div>
      {reasons?.length ? (
        <ul
          className="grid min-w-0 gap-2 pl-5.5 text-body-sm text-content-primary"
          aria-labelledby={titleId}
        >
          {reasons.map((reason) => (
            <li
              key={reason.kind}
              className="flex min-w-0 items-baseline justify-between gap-x-4"
              data-merge-reason={reason.kind}
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {[
                  say(reason.title),
                  ...(reason.kind === 'review' && reason.detail ? [say(reason.detail)] : []),
                ].join(', ')}
              </span>
              {reason.action === undefined ? null : reason.action !== 'update' ? (
                link(reason.action.link, reason.title)
              ) : onUpdateBranch && reason === updates ? (
                <TextAction className="shrink-0" onClick={onUpdateBranch}>
                  {t('git.branchUpdate.update')}
                </TextAction>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
