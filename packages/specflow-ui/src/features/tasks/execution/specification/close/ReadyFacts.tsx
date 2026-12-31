import type { TFunction } from 'i18next';
import { Trans, useTranslation } from 'react-i18next';
import type { CloseMerge, ClosePreview, WorktreeFiles } from '@nevo/specflow-contracts/specs';
import type { SecuredWorkSummary } from '@nevo/specflow-contracts/workflow';
import { documentStateLabel } from '../../../../documents';
import { ExternalLink, type IntegrationPull } from '../../../../git';
import type { DocumentItem } from '../../../../specs/read-model';
import { TextAction } from '../../../../../shared/actions';
import { ITEMS_SHOWN, type BlockerTask } from '../BlockerGroups';
import { PathList } from './PathList';
import { pullAction } from './RepositoryActions';
import { Row, Rows, type DialogStatus } from '../../../../../shared/dialog-status';
import { SecuredWorkDeleted } from './SecuredWork';
import { WorktreeFileLists } from './WorktreeFileLists';

const CODE = <span className="font-mono" />;
/** On the edge of the name of a row with the attention icon. */
const UNDER_NAME = 'pl-5.5';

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

/** The Close is planned, and what it does. */
export function readyStatus(
  t: TFunction,
  {
    merge,
    archives,
    removes,
  }: {
    readonly merge: CloseMerge;
    /** False when the Specification is archived. */
    readonly archives: boolean;
    /** The files of the worktree, when all that is planned is to remove it. */
    readonly removes?: WorktreeFiles | undefined;
  },
): DialogStatus {
  const effect = effectOf(merge, archives);

  return {
    tone: 'success',
    title:
      !archives && mergesNothing(merge)
        ? t('workflowExecution.close.pending.ready')
        : t('workflowExecution.close.ready'),
    detail: (
      <Trans i18nKey={effect.key} values={{ branch: effect.branch }} components={{ code: CODE }} />
    ),
    show: t('workflowExecution.close.showFiles'),
    behind: removes ? filesOf(removes) : null,
  };
}

/**
 * What else a planned Close is about, a row each and only what applies: that the local branch it goes
 * to is behind the remote's, which the Close would make diverge, what happens to the worktree,
 * the documents still only their initial content, what is not delivered, and the discarded agent work
 * that goes with it.
 */
export function ReadyRows({
  behind,
  openRequest,
  abandoned,
  reason,
  documents,
  worktree,
  keepsWorktree,
  tasks,
  securedWork,
  onSeeTasks,
}: {
  readonly behind?:
    | {
        readonly branch: string;
        readonly pull: IntegrationPull;
        /** The Close runs. */
        readonly disabled: boolean;
        readonly onPulled: () => void;
      }
    | undefined;
  /** The pull request of the work that is still open, with all of it integrated: the Close closes it. */
  readonly openRequest?: ClosePreview['openChangeRequest'];
  readonly abandoned: boolean;
  /** Why it was abandoned. */
  readonly reason?: string | undefined;
  readonly documents: readonly Pick<DocumentItem, 'id' | 'title' | 'filename' | 'contentState'>[];
  readonly worktree?: WorktreeFiles | undefined;
  readonly keepsWorktree: boolean;
  /** Those the Close may record as not delivered; none once the Specification is archived. */
  readonly tasks?: ReadonlyMap<string, BlockerTask> | undefined;
  readonly securedWork: readonly SecuredWorkSummary[];
  readonly onSeeTasks: () => void;
}) {
  const { t } = useTranslation();
  // The run has ended or ends with the Close: no relation applies, only the content state.
  const initialOnly = documents
    .filter(
      (document) =>
        documentStateLabel(document.contentState, undefined, { stepOnScreen: false })?.contentOnly,
    )
    .map((document) => document.filename ?? document.title);
  const notDelivered = [...(tasks?.values() ?? [])].filter(
    (task) => task.statusId === 'cancelled' || task.statusId === 'abandoned',
  );
  if (
    !behind &&
    !openRequest &&
    !abandoned &&
    !worktree &&
    [initialOnly, notDelivered, securedWork].every(({ length }) => length === 0)
  ) {
    return null;
  }

  return (
    <Rows>
      {behind ? (
        <Row
          name={t('workflowExecution.close.repository.behindUpstream.title', {
            branch: behind.branch,
          })}
          action={pullAction(t, behind.pull, behind.onPulled, behind.disabled)}
          outcome={behind.pull.notice}
        />
      ) : null}
      {openRequest ? (
        <Row
          name={t('workflowExecution.close.throughRequest.closesOpen', {
            number: openRequest.number,
          })}
          link={
            <ExternalLink href={openRequest.url} about={`#${openRequest.number}`}>
              {t('git.page.action.openPull')}
            </ExternalLink>
          }
        />
      ) : null}
      {worktree ? <WorktreeRow files={worktree} keeps={keepsWorktree} /> : null}
      {initialOnly.length > 0 ? (
        <Row
          name={t('workflowExecution.close.initialDocuments', { count: initialOnly.length })}
          show={t('workflowExecution.close.show')}
        >
          <PathList paths={initialOnly} />
        </Row>
      ) : null}
      {abandoned || notDelivered.length > 0 ? (
        <Row
          name={
            notDelivered.length > 0
              ? t('workflowExecution.close.notDelivered', { count: notDelivered.length })
              : t('workflowExecution.close.abandoned')
          }
          show={t('workflowExecution.close.show')}
        >
          <p>
            {reason === undefined
              ? null
              : `${t('workflowExecution.close.afterAbandon', { reason })} `}
            {t('workflowExecution.close.effect.notDelivered')}
          </p>
          {notDelivered.length > 0 ? (
            <ul className="grid list-disc gap-0.5 pl-5 marker:text-content-muted">
              {notDelivered.slice(0, ITEMS_SHOWN).map((task) => (
                <li key={task.id} className="[overflow-wrap:anywhere]">
                  {task.title}
                </li>
              ))}
              {notDelivered.length > ITEMS_SHOWN ? (
                <li className="list-none">
                  <TextAction onClick={onSeeTasks}>
                    {t('workflowExecution.exit.more', { count: notDelivered.length - ITEMS_SHOWN })}
                  </TextAction>
                </li>
              ) : null}
            </ul>
          ) : null}
        </Row>
      ) : null}
      <SecuredWorkDeleted items={securedWork} tasks={tasks ?? new Map()} />
    </Rows>
  );
}

const filesOf = (files: WorktreeFiles) =>
  files.remove.count + files.copy.count > 0 ? <WorktreeFileLists files={files} /> : null;

/**
 * What the Close does with the worktree: removes it, or leaves it on disk. When that is the only way,
 * a line under it says why and what is left to the person.
 */
function WorktreeRow({ files, keeps }: { readonly files: WorktreeFiles; readonly keeps: boolean }) {
  const { t } = useTranslation();
  if (files.keepOnly !== undefined) {
    return (
      <Row
        attention
        name={t('workflowExecution.close.worktree.stays')}
        show={t('workflowExecution.close.why')}
        outcome={
          // As near to the name as the line under the status above.
          <p className={`${UNDER_NAME} -mt-2 text-body-sm text-content-secondary`}>
            {t(`workflowExecution.close.worktree.staysFor.${files.keepOnly}`)}
          </p>
        }
      >
        {files.keepOnly === 'too-many-files' || files.keepOnly === 'too-large' ? (
          <OverLimit files={files} />
        ) : null}
      </Row>
    );
  }

  return keeps ? (
    <Row name={t('workflowExecution.close.worktree.stays')} />
  ) : (
    <Row
      name={t('workflowExecution.close.worktree.isRemoved')}
      show={t('workflowExecution.close.showFiles')}
    >
      {filesOf(files)}
    </Row>
  );
}

/** The limit the worktree is over, and where most of its files are. */
function OverLimit({ files: { ask, mostFilesIn } }: { readonly files: WorktreeFiles }) {
  const { t } = useTranslation();

  return (
    <p className={`${UNDER_NAME} [overflow-wrap:anywhere]`}>
      {/* The list to decide about has all of its files unless they are over its own limit. */}
      {ask.count > ask.entries.length
        ? t('workflowExecution.close.worktree.askLimit', {
            limit: ask.entries.length,
            total: ask.count,
          })
        : t('workflowExecution.close.worktree.copyLimit')}{' '}
      {mostFilesIn === undefined ? null : (
        <Trans
          i18nKey="workflowExecution.close.worktree.mostFilesIn"
          values={{ path: mostFilesIn }}
          components={{ code: CODE }}
        />
      )}
    </p>
  );
}
