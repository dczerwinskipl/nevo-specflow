import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { changeRequestKeys, useAwaitedRead } from '../../read-model';
import type { LeftOut } from '../../remote/leftOut';
import { MergeLine } from './MergeLine';
import { MergeRunDialog, MergeRunLine } from './RequestedMerge';
import { useMarkReady } from './useMarkReady';
import { usePullRequestMerge, type MergedPullRequest } from './usePullRequestMerge';

/** The merge of the chosen pull request on the CI/CD page: its line in the band, and the dialog. */
export function PullRequestMerge({
  leftOut,
  note,
  onUpdateBranch,
  resultRef,
  ...pullRequest
}: MergedPullRequest & {
  readonly can: { readonly push: boolean; readonly merge: boolean };
  readonly leftOut: LeftOut;
  readonly note: string | undefined;
  readonly onUpdateBranch: (() => void) | undefined;
  /** Gets the focus when the dialog closes by itself: what opened it may be gone. */
  readonly resultRef: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const { specId, provider, changeRequest, can, stale } = pullRequest;
  const { number, state, merge: hostState } = changeRequest;
  const waiting = useAwaitedRead(specId, changeRequestKeys.details(specId, number))?.holds === true;
  const ready = useMarkReady(specId, provider, changeRequest);
  const merge = usePullRequestMerge(pullRequest);
  const { refusal, mergedCommit } = merge;

  const line = merge.line ? (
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
        onCloseAutoFocus={(event) => {
          if (merge.isOver()) {
            event.preventDefault();
            resultRef.current?.focus();
          }
        }}
      />
    </>
  );
}
