import { Trans, useTranslation } from 'react-i18next';
import { Typography } from '@nevo/ui';
import type { CloseMerge, WorktreeFiles } from '@nevo/specflow-contracts/specs';
import { documentStateLabel } from '../../../../documents';
import type { DocumentItem } from '../../../../specs/read-model';
import { TextAction } from '../../../../../shared/actions';
import { ITEMS_SHOWN, type BlockerTask } from '../BlockerGroups';
import { Fact } from './Fact';
import { WorktreeFact } from './WorktreeFact';

const CODE = <span className="font-mono" />;

/** Documents the Documents fact names before "+N". */
const DOCUMENT_NAMES = 3;

function effectOf(merge: CloseMerge, archives: boolean) {
  if (merge.status === 'integrates') {
    return {
      branch: merge.targetBranch,
      key: !archives
        ? merge.commitsAhead === 0
          ? ('workflowExecution.close.effect.merged' as const)
          : ('workflowExecution.close.effect.merges' as const)
        : merge.contentOnTarget
          ? ('workflowExecution.close.effect.onTarget' as const)
          : merge.commitsAhead === 0
            ? ('workflowExecution.close.effect.archives' as const)
            : ('workflowExecution.close.effect.merges' as const),
    };
  }

  switch (merge.reason) {
    case 'primary-checkout':
      return {
        branch: merge.sourceBranch,
        key: 'workflowExecution.close.effect.archives' as const,
      };
    case 'archive-only':
      return {
        branch: merge.sourceBranch,
        key: 'workflowExecution.close.effect.archiveOnly' as const,
      };
    case 'already-merged-externally':
      return { branch: merge.targetBranch, key: 'workflowExecution.close.effect.merged' as const };
    case 'git-off':
      return {
        branch: '',
        key:
          merge.checkout === 'linked'
            ? ('workflowExecution.close.effect.gitOffLinked' as const)
            : ('workflowExecution.close.effect.gitOff' as const),
      };
  }
}

/** The target already has the branch of an archived Specification: only its worktree is left. */
export const mergesNothing = (merge: CloseMerge) =>
  effectOf(merge, false).key === 'workflowExecution.close.effect.merged';

/** The Close is planned, and what it does. `archives`: false when the Specification is archived. */
export function ReadyStatus({
  merge,
  archives,
}: {
  readonly merge: CloseMerge;
  readonly archives: boolean;
}) {
  const { t } = useTranslation();
  const effect = effectOf(merge, archives);

  return (
    <Fact
      tone="success"
      title={
        !archives && mergesNothing(merge)
          ? t('workflowExecution.close.pending.ready')
          : t('workflowExecution.close.ready')
      }
      detail={
        <Trans
          i18nKey={effect.key}
          values={{ branch: effect.branch }}
          components={{ code: CODE }}
        />
      }
    />
  );
}

/**
 * What else a planned Close is about, a row each and only what applies: an abandoned Specification,
 * the documents still only their initial content, and the worktree.
 */
export function ReadyFacts({
  abandoned,
  reason,
  documents,
  worktree,
  keepsWorktree,
}: {
  readonly abandoned: boolean;
  /** Why it was abandoned. */
  readonly reason?: string | undefined;
  readonly documents: readonly Pick<DocumentItem, 'id' | 'title' | 'filename' | 'contentState'>[];
  readonly worktree?: WorktreeFiles | undefined;
  readonly keepsWorktree: boolean;
}) {
  const { t } = useTranslation();
  // The run has ended or ends with the Close: no relation applies, only the content state.
  const initialOnly = documents
    .filter(
      (document) =>
        documentStateLabel(document.contentState, undefined, { stepOnScreen: false })?.contentOnly,
    )
    .map((document) => document.filename ?? document.title);
  if (!abandoned && initialOnly.length === 0 && !worktree) {
    return null;
  }

  return (
    <div className="grid min-w-0 gap-5">
      {abandoned ? (
        <Fact
          title={
            reason === undefined
              ? t('workflowExecution.close.effect.notDelivered')
              : t('workflowExecution.close.afterAbandon', { reason })
          }
          detail={
            reason === undefined ? undefined : t('workflowExecution.close.effect.notDelivered')
          }
        />
      ) : null}
      {initialOnly.length > 0 ? (
        <Fact
          title={t('workflowExecution.close.initialDocuments')}
          detail={[
            ...initialOnly.slice(0, DOCUMENT_NAMES),
            ...(initialOnly.length > DOCUMENT_NAMES
              ? [
                  t('workflowExecution.close.documentsMore', {
                    count: initialOnly.length - DOCUMENT_NAMES,
                  }),
                ]
              : []),
          ].join(', ')}
        />
      ) : null}
      {worktree ? <WorktreeFact files={worktree} keeps={keepsWorktree} /> : null}
    </div>
  );
}

/** The Tasks the Close records as not delivered; nothing when every Task is done. */
export function NotDeliveredTasks({
  tasks,
  onSeeTasks,
}: {
  readonly tasks: ReadonlyMap<string, BlockerTask>;
  readonly onSeeTasks: () => void;
}) {
  const { t } = useTranslation();
  const notDelivered = [...tasks.values()].filter(
    (task) => task.statusId === 'cancelled' || task.statusId === 'abandoned',
  );
  if (notDelivered.length === 0) {
    return null;
  }

  return (
    <section className="grid gap-2" aria-label={t('workflowExecution.close.notDelivered')}>
      <Typography as="h3" variant="label-sm">
        {t('workflowExecution.close.notDelivered')}
      </Typography>
      <ul className="grid gap-1 text-body-sm">
        {notDelivered.slice(0, ITEMS_SHOWN).map((task) => (
          <li key={task.id} className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
            <span>{task.title}</span>
            <span className="font-mono text-content-muted">{task.id}</span>
          </li>
        ))}
        {notDelivered.length > ITEMS_SHOWN ? (
          <li>
            <TextAction onClick={onSeeTasks}>
              {t('workflowExecution.exit.more', { count: notDelivered.length - ITEMS_SHOWN })}
            </TextAction>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
