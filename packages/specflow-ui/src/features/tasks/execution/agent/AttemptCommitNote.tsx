import type { CommitChangesTarget } from '../changes/commitChanges';
import { Trans, useTranslation } from 'react-i18next';
import { Collapsible, InlineNote } from '@nevo/ui';
import { WorkflowRefusalAlert } from '../WorkflowRefusalAlert';
import { POLL_MS } from './usePolling';
import type { SecureDisposition } from './switchAgent';
import { productIcons } from '../../../../shared/product-icons';
import {
  FailedAttemptCommit,
  PendingAttemptCommit,
  RetryAttemptCommit,
  commitReason,
  useStalled,
} from '../../../git';

const CODE = <span className="font-mono whitespace-nowrap text-content-primary" />;
const STRONG = <span className="font-medium text-content-primary" />;
const MONO = 'font-mono text-content-primary [overflow-wrap:anywhere]';
/** At most this many files are named, as the Close dialog lists them; the rest are counted. */
const PATHS_SHOWN = 5;
/**
 * A snapshot (a stash or a discard) still pending after this time made no progress: its retry is offered.
 * It waits for no Git operation, so this is shorter than for a commit.
 */
const SNAPSHOT_STALLED_MS = 3 * POLL_MS;

/**
 * What became of the work of an agent attempt that finished (the commit it makes when the agent
 * finishes, D15), as the Now block of the step that follows, or of the result waiting for the
 * owner's confirmation, says it. `waits: 'confirm'`: the owner's Confirm and Reject wait for the
 * commit; `waits: 'workflow'`: nothing of the specification's workflow can change until it ran.
 */
export type AttemptCommitView =
  | {
      readonly state: 'committed';
      readonly stepTitle: string;
      readonly branch?: string;
      /** The commit the attempt made, with how many of its paths are documents and files. */
      readonly sha?: string;
      readonly documents?: number;
      readonly files?: number;
      /** The Changes viewer's target of the commit (its full sha and the attempt it names). */
      readonly changes?: CommitChangesTarget;
    }
  | {
      readonly state: 'pending';
      readonly stepTitle: string;
      readonly waits?: 'workflow';
      /** A set-aside's or discard's snapshot is what waits (ADR 0037), not the commit. */
      readonly secure?: SecureDisposition;
    }
  | {
      readonly state: 'failed';
      readonly waits?: 'confirm' | 'workflow';
      /** The attempt whose commit Retry commit makes again. */
      readonly step: string;
      readonly attempt: number;
      readonly stepTitle: string;
      /** The step that cannot be run with an agent until the commit is made. */
      readonly nextTitle?: string;
      readonly code: string;
      /** What Git itself said when it refused the commit; it says more than the code. */
      readonly gitMessage?: string;
      readonly branch?: string;
      readonly paths: readonly string[];
      readonly count?: number;
      /**
       * A set-aside's or discard's snapshot is what failed (ADR 0037), not the commit: Retry set
       * aside or Retry discard. `paths` are then the agent's files it sets back; `records`,
       * SpecFlow's documents and records of the attempt, which are committed after it and never
       * set aside or discarded.
       */
      readonly secure?: SecureDisposition;
      readonly records?: number;
    };

function Committed({
  commit,
}: {
  readonly commit: Extract<AttemptCommitView, { state: 'committed' }>;
}) {
  const { t } = useTranslation();
  const counts = [
    commit.documents
      ? t('workflowExecution.attemptCommit.countDocuments', { count: commit.documents })
      : undefined,
    commit.files
      ? t('workflowExecution.attemptCommit.countFiles', { count: commit.files })
      : undefined,
  ].filter(Boolean);
  const list =
    counts.length > 0 ? `: ${counts.join(t('workflowExecution.attemptCommit.and'))}` : '';
  const key = commit.sha
    ? commit.branch
      ? 'workflowExecution.attemptCommit.committedShaOn'
      : 'workflowExecution.attemptCommit.committedSha'
    : commit.branch
      ? 'workflowExecution.attemptCommit.committedOn'
      : 'workflowExecution.attemptCommit.committed';

  return (
    <InlineNote tone="info" icon={productIcons.commit} data-now-attempt-commit="committed">
      <Trans
        i18nKey={key}
        values={{
          step: commit.stepTitle,
          branch: commit.branch,
          sha: commit.sha?.slice(0, 7),
          list,
        }}
        components={{ code: CODE }}
      />
    </InlineNote>
  );
}

type PendingView = Extract<AttemptCommitView, { state: 'pending' }>;

function Pending({
  specId,
  commit,
  retrying,
  error,
  onRetry,
}: {
  readonly specId: string;
  readonly commit: PendingView;
  readonly retrying: boolean;
  readonly error: unknown;
  readonly onRetry: () => void;
}) {
  const { t } = useTranslation();
  const retry = { specId, retrying, onRetry };

  return (
    <div className="grid gap-2" data-now-attempt-commit="pending">
      <InlineNote tone="info" icon={productIcons.commit} role="status">
        {commit.secure === undefined ? (
          <PendingAttemptCommit
            {...retry}
            step={commit.stepTitle}
            stalled={
              commit.waits === 'workflow'
                ? t('workflowExecution.attemptCommit.stalledWorkflow')
                : t('workflowExecution.attemptCommit.stalled')
            }
          />
        ) : (
          <PendingSnapshot {...retry} commit={commit} secure={commit.secure} />
        )}
      </InlineNote>
      {error ? <WorkflowRefusalAlert error={error} specId={specId} /> : null}
    </div>
  );
}

function PendingSnapshot({
  commit,
  secure,
  ...retry
}: {
  readonly specId: string;
  readonly commit: PendingView;
  readonly secure: SecureDisposition;
  readonly retrying: boolean;
  readonly onRetry: () => void;
}) {
  const { t } = useTranslation();
  const setAside = secure === 'set-aside';
  const stalled = useStalled(SNAPSHOT_STALLED_MS);

  return (
    <>
      {setAside
        ? t('workflowExecution.attemptCommit.pendingSetAside', { step: commit.stepTitle })
        : t('workflowExecution.attemptCommit.pendingDiscard', { step: commit.stepTitle })}
      {commit.waits === 'workflow' ? (
        <>
          {' '}
          {setAside
            ? t('workflowExecution.attemptCommit.blocksWorkflowSetAside')
            : t('workflowExecution.attemptCommit.blocksWorkflowDiscard')}
        </>
      ) : null}
      {stalled || retry.retrying ? (
        <>
          {' '}
          {setAside
            ? t('workflowExecution.attemptCommit.stalledSetAside')
            : t('workflowExecution.attemptCommit.stalledDiscard')}
          <div className="mt-2">
            <RetryAttemptCommit {...retry} secure={secure} />
          </div>
        </>
      ) : null}
    </>
  );
}

function Failed({
  specId,
  commit,
  retrying,
  error,
  onRetry,
}: {
  readonly specId: string;
  readonly commit: Extract<AttemptCommitView, { state: 'failed' }>;
  readonly retrying: boolean;
  readonly error: unknown;
  readonly onRetry: () => void;
}) {
  const { t } = useTranslation();
  const shown = commit.paths.slice(0, PATHS_SHOWN);
  const count = commit.count ?? commit.paths.length;
  const more = count - shown.length;
  const reason = commitReason(t, commit.code, commit.gitMessage);
  const paths = (
    <ul className="mt-1 grid list-disc gap-0.5 pl-5 text-body-sm marker:text-content-muted">
      {shown.map((path) => (
        <li key={path} className={MONO}>
          {path}
        </li>
      ))}
      {more > 0 ? (
        <li className="list-none text-content-muted">
          {t('workflowExecution.agent.blocker.dirty.more', { count: more })}
        </li>
      ) : null}
    </ul>
  );

  if (commit.secure !== undefined) {
    const setAside = commit.secure === 'set-aside';

    // A stash or discard that failed: what failed and the way on; the files, SpecFlow's records and
    // the code behind Details.
    return (
      <div className="grid gap-2" data-now-attempt-commit="failed">
        <div className="grid gap-1" role="alert">
          <InlineNote tone="attention">
            <span className="grid gap-1">
              <span>
                <Trans
                  i18nKey={
                    setAside
                      ? 'workflowExecution.attemptCommit.failedSetAside'
                      : 'workflowExecution.attemptCommit.failedDiscard'
                  }
                  values={{ step: commit.stepTitle, reason }}
                  components={{ strong: STRONG }}
                />
              </span>
              <span>
                {commit.waits === 'confirm'
                  ? t('workflowExecution.attemptCommit.blocksConfirm')
                  : commit.waits === 'workflow'
                    ? setAside
                      ? t('workflowExecution.attemptCommit.blocksWorkflowFailedSetAside')
                      : t('workflowExecution.attemptCommit.blocksWorkflowFailedDiscard')
                    : commit.nextTitle
                      ? t('workflowExecution.attemptCommit.blocksNext', { next: commit.nextTitle })
                      : t('workflowExecution.attemptCommit.blocksAgent')}
              </span>
            </span>
          </InlineNote>
          <div className="grid gap-2 pl-6 text-body-sm text-content-secondary">
            <Collapsible density="inline">
              <Collapsible.Trigger>
                {t('workflowExecution.attemptCommit.details')}
              </Collapsible.Trigger>
              <Collapsible.Content>
                <div className="grid gap-1">
                  <p>
                    {setAside
                      ? t('workflowExecution.attemptCommit.staysSetAside', { count })
                      : t('workflowExecution.attemptCommit.staysDiscard', { count })}
                    {commit.records !== undefined ? (
                      <>
                        {' '}
                        {setAside
                          ? t('workflowExecution.attemptCommit.recordsSetAside', {
                              count: commit.records,
                            })
                          : t('workflowExecution.attemptCommit.recordsDiscard', {
                              count: commit.records,
                            })}
                      </>
                    ) : null}
                  </p>
                  <p>
                    <Trans
                      i18nKey="workflowExecution.attemptCommit.code"
                      values={{ code: commit.code }}
                      components={{ code: CODE }}
                    />
                  </p>
                  {paths}
                </div>
              </Collapsible.Content>
            </Collapsible>
            <div>
              <RetryAttemptCommit
                specId={specId}
                retrying={retrying}
                onRetry={onRetry}
                secure={commit.secure}
              />
            </div>
          </div>
        </div>
        {error ? <WorkflowRefusalAlert error={error} specId={specId} /> : null}
      </div>
    );
  }

  // What failed, Git's cause and the way on; the files, the branch and the code behind their count.
  const [, ...rest] = (commit.gitMessage ?? '').split('\n');

  return (
    <div className="grid gap-2" data-now-attempt-commit="failed">
      <div className="grid gap-1" role="alert">
        <InlineNote tone="attention">
          <FailedAttemptCommit
            specId={specId}
            step={commit.stepTitle}
            code={commit.code}
            gitMessage={commit.gitMessage}
            waiting={
              commit.waits === 'confirm'
                ? t('workflowExecution.attemptCommit.confirmWaits')
                : undefined
            }
          >
            {commit.waits === 'confirm'
              ? t('workflowExecution.attemptCommit.blocksConfirm')
              : commit.waits === 'workflow'
                ? t('workflowExecution.attemptCommit.blocksWorkflowFailed')
                : commit.nextTitle
                  ? t('workflowExecution.attemptCommit.blocksNext', { next: commit.nextTitle })
                  : t('workflowExecution.attemptCommit.blocksAgent')}
          </FailedAttemptCommit>
        </InlineNote>
        <div className="grid gap-3 pl-6 text-body-sm text-content-secondary">
          <Collapsible density="inline">
            <Collapsible.Trigger>
              {count > 0
                ? t('workflowExecution.attemptCommit.filesWait', { count })
                : t('workflowExecution.attemptCommit.details')}
            </Collapsible.Trigger>
            <Collapsible.Content>
              <div className="grid gap-1">
                {count > 0 ? (
                  <p>
                    <Trans
                      i18nKey={
                        commit.branch
                          ? 'workflowExecution.attemptCommit.staysOn'
                          : 'workflowExecution.attemptCommit.stays'
                      }
                      count={count}
                      values={{ branch: commit.branch }}
                      components={{ code: CODE }}
                    />
                  </p>
                ) : null}
                <p>
                  <Trans
                    i18nKey="workflowExecution.attemptCommit.code"
                    values={{ code: commit.code }}
                    components={{ code: CODE }}
                  />
                </p>
                {rest.map((line) => (
                  <p key={line} className={MONO}>
                    {line}
                  </p>
                ))}
                {count > 0 ? paths : null}
              </div>
            </Collapsible.Content>
          </Collapsible>
          <div>
            <RetryAttemptCommit
              specId={specId}
              retrying={retrying}
              onRetry={onRetry}
              secure={commit.secure}
            />
          </div>
        </div>
      </div>
      {error ? <WorkflowRefusalAlert error={error} specId={specId} /> : null}
    </div>
  );
}

/**
 * The commit of a finished agent attempt: where it landed, that it is being made (with Retry commit
 * once it stays pending) or waits for a Git operation, or why it was not and the way on.
 */
export function AttemptCommitNote({
  specId,
  commit,
  retrying,
  error,
  onRetry,
}: {
  /** The Specification whose checkout holds the attempt's work. */
  readonly specId: string;
  readonly commit: AttemptCommitView;
  readonly retrying: boolean;
  readonly error: unknown;
  readonly onRetry: () => void;
}) {
  return commit.state === 'committed' ? (
    <Committed commit={commit} />
  ) : commit.state === 'pending' ? (
    <Pending specId={specId} commit={commit} retrying={retrying} error={error} onRetry={onRetry} />
  ) : (
    <Failed specId={specId} commit={commit} retrying={retrying} error={error} onRetry={onRetry} />
  );
}
