import type { ReactNode, Ref } from 'react';
import { Button } from '@nevo/ui';
import type { ChangeRequest, HostingProvider, MergeState } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { message, useMessage, type Message, type MessageKey } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { ExternalLink } from '../ExternalLink';
import { factOf, reasonOf, type Fact } from './mergeTexts';
import { StatusLine } from './StatusLine';

/** The user has no right to it in SpecFlow, whatever the host allows. */
const NOT_ALLOWED: Fact = {
  tone: 'info',
  title: message('git.changeRequests.merge.noPermission'),
};

/** Marking a draft as ready, from its line. */
export interface ReadyAction {
  readonly start: () => void;
  readonly pending: boolean;
  /** Why it is still a draft after the last try. */
  readonly failure?: string | undefined;
}

/**
 * Whether the Git host would merge the pull request now, or what is missing: one line in the band
 * with the result of CI. It repeats what the Runtime read (ADR 0048) and decides nothing itself.
 */
export function MergeLine({
  provider,
  changeRequest: { url, ci },
  merge,
  waiting,
  note,
  refusal,
  onUpdateBranch,
  onMerge,
  mergeButton,
  ready,
}: {
  readonly provider: HostingProvider;
  readonly changeRequest: ChangeRequest;
  readonly merge: MergeState;
  /** Read before the page's last operation ended: what changes the pull request waits. */
  readonly waiting: boolean;
  /** Said under a line that has nothing else to say. */
  readonly note?: string | undefined;
  /** Why the last merge did not happen, when the dialog did not get to say it. */
  readonly refusal: string | undefined;
  /** Absent where an update of the branch does not help: it merges another branch than `base`. */
  readonly onUpdateBranch: (() => void) | undefined;
  /** Opens the merge; absent: the user may not merge in SpecFlow. */
  readonly onMerge: (() => void) | undefined;
  readonly mergeButton?: Ref<HTMLButtonElement> | undefined;
  /** Absent: the user may not do it in SpecFlow. */
  readonly ready: ReadyAction | undefined;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const found = factOf(merge, provider, ci);
  const { tone, title, detail, action, missing } =
    found.action === 'merge' && !onMerge ? NOT_ALLOWED : found;
  const link = (key: MessageKey, about: Message) => (
    <ExternalLink href={url} about={say(about)}>
      {String(t(key))}
    </ExternalLink>
  );
  const reasons = missing?.map((blocker) => ({
    kind: blocker.kind,
    ...reasonOf(blocker, merge.base, provider.name),
  }));
  // One update of the branch answers a conflict and a branch that is behind.
  const updates = reasons?.find((reason) => reason.action === 'update');
  const markReady = ready
    ? {
        disabled: ready.pending || waiting,
        'aria-busy': ready.pending,
        onClick: ready.start,
        children: t('git.changeRequests.ready.mark'),
      }
    : undefined;

  function endOf(): ReactNode {
    switch (action) {
      case undefined:
        return null;
      case 'update':
        return onUpdateBranch ? (
          <Button variant="secondary" onClick={onUpdateBranch}>
            {t('git.branchUpdate.update')}
          </Button>
        ) : null;
      case 'ready':
        return markReady ? <Button variant="secondary" {...markReady} /> : null;
      case 'merge':
        return (
          <Button
            ref={mergeButton}
            variant={merge.state === 'ready' && !waiting ? 'primary' : 'secondary'}
            disabled={waiting}
            onClick={onMerge}
          >
            {t(
              merge.via === 'queue'
                ? 'git.changeRequests.mergeDialog.queue'
                : 'git.changeRequests.mergeDialog.merge',
            )}
          </Button>
        );
      default:
        return link(action.link, title);
    }
  }

  const readyDetail =
    action === 'ready'
      ? ready
        ? ready.failure
        : t('git.changeRequests.ready.noPermission')
      : undefined;

  return (
    <StatusLine
      tone={tone}
      title={say(title)}
      detail={refusal ?? readyDetail ?? (detail ? say(detail) : note)}
      end={endOf()}
    >
      {(titleId) =>
        reasons?.length ? (
          <ul
            // On touch a row is as tall as the target of its action, so no target reaches another row.
            className="grid min-w-0 gap-2 pl-5.5 text-body-sm text-content-primary pointer-coarse:-mt-2 pointer-coarse:-mb-1.5 pointer-coarse:gap-0 pointer-coarse:[--target-size:2rem]"
            aria-labelledby={titleId}
          >
            {reasons.map((reason) => (
              <li key={reason.kind} className="grid min-w-0 gap-1" data-merge-reason={reason.kind}>
                <div className="flex min-w-0 items-baseline justify-between gap-x-4 pointer-coarse:py-[calc((2rem-1lh)/2)]">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {[
                      say(reason.title),
                      ...(reason.kind === 'review' && reason.detail ? [say(reason.detail)] : []),
                    ].join(', ')}
                  </span>
                  {typeof reason.action === 'object' ? (
                    link(reason.action.link, reason.title)
                  ) : reason.action === 'ready' && markReady ? (
                    <TextAction className="shrink-0" {...markReady} />
                  ) : onUpdateBranch && reason === updates ? (
                    <TextAction className="shrink-0" onClick={onUpdateBranch}>
                      {t('git.branchUpdate.update')}
                    </TextAction>
                  ) : null}
                </div>
                {reason.action === 'ready' && ready?.failure ? (
                  <p
                    className="text-content-secondary pointer-coarse:-mt-2 pointer-coarse:pb-2"
                    role="status"
                  >
                    {ready.failure}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null
      }
    </StatusLine>
  );
}
