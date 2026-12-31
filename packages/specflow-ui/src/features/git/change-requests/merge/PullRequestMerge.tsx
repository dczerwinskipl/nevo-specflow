import { useEffect, useEffectEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import { closingAction } from '../../next-action/closing';
import { changeRequestKeys, useAwaitedRead, useCheckoutGitState } from '../../read-model';
import type { LeftOut } from '../../remote/leftOut';
import { ClosingLine } from '../ClosingLine';
import { MergeLine } from './MergeLine';
import { isOffered } from './mergeRequest';
import { MergeRunDialog, MergeRunLine } from './RequestedMerge';
import { useMarkReady } from './useMarkReady';
import { usePullRequestMerge, type MergedPullRequest } from './usePullRequestMerge';

/** Another page asked for the merge: the dialog opens once, when it is known that it can. */
export interface AskedMerge {
  readonly isAsked: boolean;
  readonly onAnswered: () => void;
}

/** The merge of the chosen pull request on the CI/CD page: its line in the band, and the dialog. */
export function PullRequestMerge({
  integration,
  leftOut,
  note,
  onUpdateBranch,
  asked,
  resultRef,
  ...pullRequest
}: Omit<MergedPullRequest, 'of' | 'rebasing'> & {
  readonly specId: string;
  /** The branch that the Specification goes into. */
  readonly integration: string | undefined;
  readonly can: { readonly push: boolean; readonly merge: boolean };
  readonly leftOut: LeftOut;
  readonly note: string | undefined;
  readonly onUpdateBranch: (() => void) | undefined;
  readonly asked?: AskedMerge | undefined;
  /** Gets the focus after the dialog when the button that opened it is gone. */
  readonly resultRef: RefObject<HTMLElement | null>;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const say = useMessage();
  const { specId, provider, changeRequest, stale } = pullRequest;
  // Nothing is merged then, also by a list that was read before.
  const closing = useSpecificationWorkspace(specId).data?.closing;
  const can = closing ? { push: false, merge: false } : pullRequest.can;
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
    rebasing: checkout?.operation?.kind === 'rebase',
  });
  const { refusal, mergedCommit } = merge;

  // Until the checks are read the pull request is the one of the list, which can be older.
  const isAsked = asked?.isAsked === true && pullRequest.read.at > 0;
  const answer = useEffectEvent(() => {
    // One that was refused did not happen: this is another try.
    const isFree = merge.progress === undefined || merge.progress.kind === 'refused';
    if (can.merge && !stale && isOffered(changeRequest) && isFree) {
      merge.open();
    }

    asked?.onAnswered();
  });
  useEffect(() => {
    if (isAsked) {
      answer();
    }
  }, [isAsked]);

  const line =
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
    ) : hostState && !stale && state === 'open' ? (
      <MergeLine
        provider={provider}
        changeRequest={changeRequest}
        merge={hostState}
        waiting={waiting}
        note={note}
        refusal={
          refusal && !refusal.isSaidByState
            ? [refusal.title, ...refusal.details].map((part) => say(part)).join('. ')
            : undefined
        }
        onUpdateBranch={onUpdateBranch}
        onMerge={can.merge ? merge.open : undefined}
        mergeButton={merge.mergeButton}
        ready={can.push ? ready : undefined}
      />
    ) : null;

  return (
    <>
      {line ? (
        <div className="mt-4" data-merge-state={merge.progress?.kind ?? hostState?.state}>
          {line}
        </div>
      ) : null}
      {state === 'merged' && mergedCommit !== undefined ? (
        <p className="mt-4 text-body-sm text-content-secondary" data-merged-commit="">
          {t('git.changeRequests.mergeRun.otherCommit', { commit: mergedCommit.slice(0, 7) })}
        </p>
      ) : null}
      <MergeRunDialog
        merge={merge}
        leftOut={leftOut}
        onCloseAutoFocus={(event) => merge.returnFocus(event, resultRef)}
      />
    </>
  );
}
