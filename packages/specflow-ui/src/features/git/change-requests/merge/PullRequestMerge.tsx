import { useEffect, useEffectEvent, useId, useRef, type ReactNode } from 'react';
import { Button } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import { closingAction } from '../../next-action/closing';
import { changeRequestKeys, useAwaitedRead, useCheckoutGitState } from '../../read-model';
import type { PullRequestList } from '../../repository/model/model';
import type { PullFacts } from '../../repository/reads/usePullFacts';
import { Note, Section } from '../../repository/sections/Section';
import { endedText } from '../changeRequestView';
import { ClosingLine } from '../ClosingLine';
import { ExternalLink } from '../ExternalLink';
import type { OutsideList } from '../LeftOutList';
import { ChangeRequestIcon } from '../stateIcons';
import { isOffered } from './mergeRequest';
import { mergeSection, type MergeRow } from './mergeRows';
import { MergeRunDialog, MergeRunLine } from './RequestedMerge';
import { StatusLine, StatusTitleId } from './StatusLine';
import { useMarkReady, type ReadyAction } from './useMarkReady';
import { usePullRequestMerge, type MergedPullRequest } from './usePullRequestMerge';

/** Another page asked for the merge: the dialog opens once, when it is known that it can. */
export interface AskedMerge {
  readonly isAsked: boolean;
  readonly onAnswered: () => void;
}

/** Where the lines lead. */
export interface MergeLinks {
  readonly onOpenBranch: () => void;
  /** The changes of a pull request, on the Branch page. */
  readonly onOpenChanges: (number: number) => void;
  /** Update branch, where the Branch page has it. */
  readonly onUpdateBranch: () => void;
  /** The whole list of what stays out, from the dialog. */
  readonly onOpenList: (list: OutsideList) => void;
}

/** Update branch or Mark as ready, with why it waits beside it. */
const Step = ({
  label,
  isHeld,
  isPending = false,
  reason,
  onPress,
}: {
  readonly label: string;
  readonly isHeld: boolean;
  readonly isPending?: boolean;
  readonly reason?: string | undefined;
  readonly onPress: () => void;
}) => (
  <>
    <Button
      size="sm"
      variant="secondary"
      disabled={isHeld || isPending}
      aria-busy={isPending || undefined}
      onClick={onPress}
    >
      {label}
    </Button>
    {reason ? (
      <div className="min-w-0 flex-1 basis-56" role="status">
        <Note>{reason}</Note>
      </div>
    ) : null}
  </>
);

function Row({
  row: { id, tone, title, detail, link, step },
  pull,
  update,
  ready,
  refusal,
  links,
}: {
  readonly row: MergeRow;
  readonly pull: MergedPullRequest['changeRequest'];
  readonly update: PullFacts['update'];
  readonly ready: ReadyAction & { readonly isHeld: boolean };
  /** Why the last merge did not happen, in place of the detail. */
  readonly refusal: string | undefined;
  readonly links: MergeLinks;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  function linkOf(): ReactNode {
    switch (link) {
      case undefined:
        return null;
      case 'branch':
        return (
          <TextAction chevron="navigate" onClick={links.onOpenBranch}>
            {t('specification.repositoryHeading')}
          </TextAction>
        );
      case 'changes':
        return (
          <TextAction onClick={() => links.onOpenChanges(pull.number)}>
            {t('git.changes.viewChanges')}
          </TextAction>
        );
      default:
        return (
          <ExternalLink href={pull.url} about={say(title)} className="pointer-coarse:text-body-md">
            {String(t(link.onHost))}
          </ExternalLink>
        );
    }
  }

  return (
    <div data-merge-row={id}>
      <StatusLine
        tone={
          tone === 'ended' ? { icon: <ChangeRequestIcon changeRequest={pull} size="sm" /> } : tone
        }
        title={say(title)}
        detail={
          refusal ??
          (detail && [detail].flat().map((part) => <div key={part.key}>{say(part)}</div>))
        }
        link={linkOf()}
        isQuiet={id !== 'state'}
        step={
          step === 'update' ? (
            <Step
              label={t('git.branchUpdate.update')}
              isHeld={update.kind !== 'ready'}
              reason={update.kind === 'held' && update.reason ? say(update.reason) : undefined}
              onPress={links.onUpdateBranch}
            />
          ) : step === 'ready' ? (
            <Step
              label={t('git.changeRequests.ready.mark')}
              isHeld={ready.isHeld}
              isPending={ready.pending}
              reason={ready.failure}
              onPress={ready.start}
            />
          ) : undefined
        }
      />
    </div>
  );
}

/**
 * The Merge section of the CI/CD page: whether the chosen pull request can be merged and what a merge
 * takes, or how it ended and what is next.
 */
export function PullRequestMerge({
  integration,
  facts,
  links,
  asked,
  next,
  className,
  ...pullRequest
}: Omit<MergedPullRequest, 'of' | 'rebasing'> & {
  readonly specId: string;
  /** The branch that the Specification goes into. */
  readonly integration: string | undefined;
  readonly can: PullRequestList['can'];
  readonly facts: PullFacts;
  readonly links: MergeLinks;
  readonly asked?: AskedMerge | undefined;
  /** What to do after the merge. */
  readonly next?: ReactNode;
  readonly className?: string;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const say = useMessage();
  const heading = useRef<HTMLHeadingElement>(null);
  const stateId = useId();
  const { specId, provider, changeRequest, stale } = pullRequest;
  // Nothing is merged then, also by a list that was read before.
  const closing = useSpecificationWorkspace(specId).data?.closing;
  const can: PullRequestList['can'] = closing
    ? { push: false, merge: false, withheld: 'closing' }
    : pullRequest.can;
  const { number, state, merge: hostState } = changeRequest;
  const waiting = useAwaitedRead(specId, changeRequestKeys.details(specId, number))?.holds === true;
  const ready = useMarkReady(specId, provider, changeRequest);
  const { state: checkout } = useCheckoutGitState(specId, {
    onlyDuringOperation: true,
    enabled: can.merge && isOffered(changeRequest),
  });
  const merge = usePullRequestMerge({
    ...pullRequest,
    of: specId,
    can,
    // Of another commit than the remote has, it must not say that it can be merged either.
    stale: stale || facts.outdated !== undefined,
    rebasing: checkout?.operation?.kind === 'rebase',
  });
  const { refusal, mergedCommit } = merge;
  const { rows, start } = mergeSection({
    pull: changeRequest,
    provider,
    facts,
    can,
    isOld: stale,
    canUpdate: changeRequest.base === integration,
    ended: endedText(changeRequest, integration, now, i18n.language),
  });

  // Until the checks are read the pull request is the one of the list, which can be older.
  const isAsked = asked?.isAsked === true && pullRequest.read.at > 0;
  const answer = useEffectEvent(() => {
    // One that was refused did not happen: this is another try.
    const isFree = merge.progress === undefined || merge.progress.kind === 'refused';
    if (start && isFree) {
      merge.open();
    }

    asked?.onAnswered();
  });
  useEffect(() => {
    if (isAsked) {
      answer();
    }
  }, [isAsked]);

  /** What stands in place of whether it can be merged. */
  const lead =
    merge.line === 'run' ? (
      <MergeRunLine merge={merge} />
    ) : closing && state === 'open' ? (
      <ClosingLine
        specId={specId}
        next={closingAction(closing, {
          host: provider.name,
          target: integration ?? 'main',
          now,
          locale: i18n.language,
        })}
      />
    ) : merge.line ? (
      <MergeRunLine merge={merge} />
    ) : undefined;

  // The host's answers are older than the merge: what they say of it as open is over.
  const isOver =
    merge.line === 'run' &&
    (merge.progress?.kind === 'merged' || merge.progress?.kind === 'queued');

  const shown = rows.filter(
    ({ id }) => !lead || (!isOver && (id === 'contents' || (id === 'outside' && !closing))),
  );
  const stateRow = lead ? undefined : shown.find(({ id }) => id === 'state');

  return (
    <Section
      marker="merge"
      title={t('git.changeRequests.page.mergeTitle')}
      headingRef={heading}
      describedBy={lead || stateRow ? stateId : undefined}
      className={className}
      action={
        start && !lead
          ? {
              label: t(
                hostState?.via === 'queue'
                  ? 'git.changeRequests.mergeDialog.queue'
                  : 'git.changeRequests.mergeDialog.merge',
              ),
              state: { kind: start === 'held' || waiting ? 'held' : 'ready' },
              onPress: merge.open,
              buttonRef: merge.mergeButton,
            }
          : undefined
      }
    >
      <div
        className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 pb-1 pointer-coarse:gap-6"
        data-merge-state={merge.progress?.kind ?? hostState?.state ?? state}
      >
        <StatusTitleId value={stateId}>{lead}</StatusTitleId>
        {shown.map((row) => (
          <StatusTitleId
            key={`${row.id}/${row.title.key}`}
            value={row === stateRow ? stateId : undefined}
          >
            <Row
              row={row}
              pull={changeRequest}
              update={facts.update}
              ready={{ ...ready, isHeld: waiting }}
              refusal={
                // The line of the run says it itself.
                !lead && row.id === 'state' && refusal && !refusal.isSaidByState
                  ? [refusal.title, ...refusal.details].map((part) => say(part)).join('. ')
                  : undefined
              }
              links={links}
            />
          </StatusTitleId>
        ))}
        {state === 'merged' && mergedCommit !== undefined ? (
          <div className="pl-5.5" data-merged-commit="">
            <Note>
              {t('git.changeRequests.mergeRun.otherCommit', { commit: mergedCommit.slice(0, 7) })}
            </Note>
          </div>
        ) : null}
        {next}
      </div>
      <MergeRunDialog
        merge={merge}
        staysOut={{ facts, onOpenList: links.onOpenList }}
        onCloseAutoFocus={(event) => merge.returnFocus(event, heading)}
      />
    </Section>
  );
}
