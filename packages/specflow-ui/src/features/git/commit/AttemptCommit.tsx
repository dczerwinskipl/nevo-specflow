import { useEffect, useState, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { Trans, useTranslation } from 'react-i18next';
import { Button } from '@nevo/ui';
import { productIcons } from '../../../shared/product-icons';
import { OpenRepository, useGitOperationHolding } from '../read-model';
import { GitOperationLine, UnlessGitOperation } from '../repository/UnlessGitOperation';

/*
 * What the commit of a finished agent attempt's work says while it is not made, for the Task's note and
 * the document's: the texts, when Retry commit is offered, and the way on. The note around it is theirs.
 */

const STRONG = <span className="font-medium text-content-primary" />;
const MESSAGE = <span className="font-mono text-content-primary [overflow-wrap:anywhere]" />;

/**
 * A commit still pending after this time made no progress (an interruption left it pending): Retry
 * commit is offered, the same action as after a failure. The Runtime makes a commit that waited for a
 * Git operation up to a minute after it ended, so this is longer.
 */
export const COMMIT_STALLED_MS = 75_000;

/** Whether `afterMs` passed since the caller mounted (a note shown while a state lasts). */
export function useStalled(afterMs: number): boolean {
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setStalled(true), afterMs);

    return () => window.clearTimeout(timer);
  }, [afterMs]);

  return stalled;
}

/** Why the commit failed in plain words; any other code is named, never explained by a guess. */
const REASONS: Readonly<
  Record<string, 'branchProtected' | 'blocked' | 'changed' | 'branchChanged'>
> = {
  BRANCH_PROTECTED: 'branchProtected',
  COMMIT_BLOCKED: 'blocked',
  MANUAL_COMMIT_CONFLICT: 'changed',
  ATTEMPT_COMMIT_BRANCH_CHANGED: 'branchChanged',
};

/**
 * Why a commit failed: Git's own message when there is one, else the code in plain words (the Close
 * dialog and the history say it the same way).
 */
export function commitReason(t: TFunction, code: string, gitMessage?: string): string {
  if (gitMessage !== undefined) {
    return t('workflowExecution.attemptCommit.reason.git', {
      message: gitMessage.replaceAll('\n', '; '),
    });
  }

  return t(`workflowExecution.attemptCommit.reason.${REASONS[code] ?? 'other'}`);
}

export interface AttemptCommitRetry {
  readonly specId: string;
  readonly retrying: boolean;
  /** The last retry answered, and what it left is being read: another one waits. */
  readonly waiting?: boolean;
  readonly onRetry: () => void;
}

export function RetryAttemptCommit({
  specId,
  retrying,
  waiting = false,
  onRetry,
  secure,
}: AttemptCommitRetry & {
  /** The set-aside's or discard's snapshot waits (ADR 0037): the retry secures again, never "commits". */
  readonly secure?: 'set-aside' | 'discard' | undefined;
}) {
  const { t } = useTranslation();
  const button = (
    <Button
      size="sm"
      variant="secondary"
      leadingIcon={productIcons.commit}
      onClick={onRetry}
      disabled={retrying || waiting}
      aria-busy={retrying}
      data-attempt-commit-retry=""
    >
      {retrying
        ? t('workflowExecution.attemptCommit.retrying')
        : secure === 'set-aside'
          ? t('workflowExecution.attemptCommit.retrySetAside')
          : secure === 'discard'
            ? t('workflowExecution.attemptCommit.retryDiscard')
            : t('workflowExecution.attemptCommit.retry')}
    </Button>
  );

  // A snapshot is no commit on the branch: a merge does not refuse it.
  return secure === undefined ? (
    <UnlessGitOperation specId={specId}>{button}</UnlessGitOperation>
  ) : (
    button
  );
}

/** The commit is not made yet: it waits for a Git operation, or SpecFlow makes it now. */
export function PendingAttemptCommit({
  step,
  stalled,
  ...retry
}: AttemptCommitRetry & {
  readonly step: string;
  /** What is said once it stays pending, before Retry commit. */
  readonly stalled: string;
}) {
  const { t } = useTranslation();
  const operation = useGitOperationHolding(retry.specId, 'commit');

  return operation ? (
    <span className="grid gap-2">
      <span>{t('workflowExecution.attemptCommit.waits', { step })}</span>
      <GitOperationLine specId={retry.specId} operation={operation} />
    </span>
  ) : (
    // Mounted when the operation ends, so a stall is counted from there.
    <Committing step={step} stalled={stalled} {...retry} />
  );
}

function Committing({ step, stalled, ...retry }: Parameters<typeof PendingAttemptCommit>[0]) {
  const { t } = useTranslation();
  // The reads keep showing it pending: it may never end by itself, so Retry commit is offered.
  const isStalled = useStalled(COMMIT_STALLED_MS);

  return (
    <>
      {t('workflowExecution.attemptCommit.pending', { step })}
      {isStalled || retry.retrying || retry.waiting ? (
        <>
          {' '}
          {stalled}
          <div className="mt-2">
            <RetryAttemptCommit {...retry} />
          </div>
        </>
      ) : null}
    </>
  );
}

/** What failed, the cause (Git's first line when it said something) and the way on, a line each. */
export function FailedAttemptCommit({
  specId,
  step,
  code,
  gitMessage,
  waiting,
  children,
}: {
  readonly specId: string;
  readonly step: string;
  readonly code: string;
  readonly gitMessage?: string | undefined;
  /** What waits for the commit, for a way on that is the owner's own commit; `children` say it themselves. */
  readonly waiting?: string | undefined;
  /** The way on when Retry commit can succeed once the cause is gone. */
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const operation = useGitOperationHolding(specId, 'commit');
  const [cause = ''] = (gitMessage ?? '').split('\n');

  return (
    <span className="grid gap-1">
      <span>
        <Trans
          i18nKey="workflowExecution.attemptCommit.failed"
          values={{ step }}
          components={{ strong: STRONG }}
        />
      </span>
      <span>
        {cause ? (
          <Trans
            i18nKey="workflowExecution.attemptCommit.causeGit"
            values={{ message: cause.replace(/^(?:error|fatal): /u, '') }}
            components={{ code: MESSAGE }}
          />
        ) : (
          t('workflowExecution.attemptCommit.cause', { reason: commitReason(t, code, gitMessage) })
        )}
      </span>
      <span>
        {REASONS[code] === 'changed' ? (
          // A retry refuses them again: the owner's own commit takes them as they are.
          <>
            {waiting ? `${waiting} ` : null}
            {t('workflowExecution.attemptCommit.commitYourself')}
            {operation ? null : (
              <>
                {' · '}
                <OpenRepository specId={specId} />
              </>
            )}
          </>
        ) : (
          children
        )}
      </span>
    </span>
  );
}
