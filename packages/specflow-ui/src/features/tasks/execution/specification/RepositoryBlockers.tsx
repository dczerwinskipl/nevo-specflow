import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { GitOperation, UncommittedHoldDetails } from '@nevo/specflow-contracts/documents';
import type { RepositoryBlocker } from '@nevo/specflow-contracts/specs';
import type { IntegrationPull } from '../../../git';
import { gitOperationKey } from '../../../git/read-model';
import { useWorkspaces } from '../../../workspaces/read-model';
import { TextAction } from '../../../../shared/actions';
import { AgentCommitRow } from './close/AgentCommitRow';
import { MONO, PathList } from './close/PathList';
import { pullAction, shownBlockers } from './close/RepositoryActions';
import { Row, Rows, type DialogStatus } from '../../../../shared/dialog-status';
import { CopyAction } from './CopyAction';
import { IntegrationBranchChoice } from './IntegrationBranchChoice';

type Checkout = 'specification' | 'integration-target';

const checkoutName = (t: TFunction, checkout: Checkout) =>
  checkout === 'specification'
    ? t('workflowExecution.close.repository.checkout.specification')
    : t('workflowExecution.close.repository.checkout.integrationTarget');

/**
 * The files SpecFlow wrote and did not commit that hold a Close (`DOCUMENT_COMMITS_PENDING`,
 * `commit-uncommitted`): a row per failed agent commit and per owner (a Specification or the installed
 * definitions) with its count. Behind an owner's row its files, how to commit them when the status
 * does not say it (`ownerLead`), that nothing brings them back once discarded, and the way to another
 * Specification.
 */
export function UncommittedOwners({
  hold,
  specId,
  onOpenSpecification,
  onRetried,
  onOpenRepository,
  ownerLead,
}: {
  readonly ownerLead?: string;
  readonly hold: UncommittedHoldDetails;
  /** The Specification being closed. */
  readonly specId: string;
  /** Opens another owner Specification's Overview. */
  readonly onOpenSpecification?: (specId: string) => void;
  /** An agent attempt's failed commit was made: the Close is checked again. */
  readonly onRetried: () => void;
  /** Leaves the dialog for the Repository screen, where an unfinished merge ends. */
  readonly onOpenRepository?: () => void;
}) {
  const { t } = useTranslation();
  const attempts = hold.attempts ?? [];
  if (hold.owners.length === 0 && attempts.length === 0) {
    return null;
  }

  const ownerName = (owner: UncommittedHoldDetails['owners'][number]) =>
    owner.kind === 'definitions'
      ? t('workflowExecution.close.uncommitted.definitions')
      : owner.specId === specId
        ? t('workflowExecution.close.uncommitted.thisSpecification')
        : (owner.title ?? t('workflowExecution.close.uncommitted.otherSpecification'));

  return (
    <Rows>
      {attempts.map((attempt) => (
        <AgentCommitRow
          key={attempt.attemptId}
          attempt={attempt}
          namesTask={attempts.length > 1}
          onRetried={onRetried}
          onOpenRepository={onOpenRepository}
        />
      ))}
      {hold.owners.map((owner, index) => (
        <Row
          key={owner.kind === 'definitions' ? `definitions-${index}` : owner.specId}
          name={t('workflowExecution.close.uncommitted.files', {
            name: ownerName(owner),
            count: owner.count,
          })}
          show={t('workflowExecution.close.showFiles')}
        >
          {ownerLead ? <p>{ownerLead}</p> : null}
          <p>{t('workflowExecution.close.uncommitted.keep')}</p>
          <PathList paths={owner.paths} count={owner.count} />
          {owner.kind === 'specification' && owner.specId !== specId && onOpenSpecification ? (
            <TextAction className="w-fit" onClick={() => onOpenSpecification(owner.specId)}>
              {t('workflowExecution.close.openSpecification')}
            </TextAction>
          ) : null}
        </Row>
      ))}
    </Rows>
  );
}

/**
 * Where the checkout is, with Copy path: its path comes from the registered workspaces
 * (`GET /api/workspaces`, `workspace.view`), never from the Close refusal. Without that read (no
 * capability, or it failed) the name of the blocker tells the checkout and there is nothing to copy.
 */
function CheckoutPath({ workspaceId }: { readonly workspaceId: string }) {
  const { t } = useTranslation();
  const workspace = useWorkspaces().data?.workspaces.find(
    (candidate) => candidate.workspaceId === workspaceId,
  );
  if (!workspace) {
    return null;
  }

  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
      <span className={MONO}>{workspace.path}</span>
      <CopyAction text={workspace.path} label={t('workflowExecution.close.repository.copyPath')} />
    </div>
  );
}

/** What stops the Close, as its status when it is the only thing and as a row beside others. */
interface Blocker {
  readonly tone?: 'info';
  readonly title: string;
  /** What to do. */
  readonly line?: string;
  readonly paths?: readonly string[];
  readonly count?: number;
  readonly checkout?: string;
}

type Simple = Exclude<RepositoryBlocker, { kind: 'integration-target-missing' }>;

function describe(
  t: TFunction,
  blocker: Simple,
  { archived, targetBranch, operation }: RepositoryContext,
): Blocker {
  const named = targetBranch !== undefined;
  const branch = { branch: targetBranch ?? '' };

  switch (blocker.kind) {
    case 'uncommitted-changes': {
      const checkout =
        blocker.checkout === 'specification'
          ? ('specification' as const)
          : ('integrationTarget' as const);

      return {
        title: t(`workflowExecution.close.repository.uncommitted.${checkout}.title`),
        line: t(`workflowExecution.close.repository.uncommitted.${checkout}.line`),
        paths: blocker.paths.map(({ path }) => path),
        count: blocker.count,
        checkout: blocker.workspaceId,
      };
    }

    case 'integration-target-branch': {
      const names = { expected: blocker.expectedBranch, branch: blocker.branch };

      return {
        title: t('workflowExecution.close.repository.targetBranch.title', names),
        line: t('workflowExecution.close.repository.targetBranch.line', names),
      };
    }

    case 'git-operation-in-progress':
      return {
        title:
          blocker.checkout === 'specification'
            ? t(gitOperationKey(operation))
            : t('workflowExecution.close.repository.gitOperation.integrationTarget'),
        line: t('workflowExecution.close.repository.gitOperation.line'),
      };

    case 'branch-detached':
      return {
        title: t('workflowExecution.close.repository.detached.title'),
        line: t('workflowExecution.close.repository.detached.line', {
          checkout: checkoutName(t, blocker.checkout),
        }),
      };
    case 'other-specification-changes':
      return {
        title: t('workflowExecution.close.repository.otherSpecification'),
        paths: blocker.paths,
        count: blocker.count,
      };
    case 'merge-conflict':
      return {
        title: archived
          ? t('workflowExecution.close.repository.archivedConflict.title')
          : named
            ? t('workflowExecution.close.repository.named.conflict.title', branch)
            : t('workflowExecution.close.repository.conflict.title'),
        line: archived
          ? t('workflowExecution.close.repository.archivedConflict.line')
          : t('workflowExecution.close.repository.conflict.line'),
        paths: blocker.paths,
        count: blocker.count,
      };
    case 'ignored-file-in-the-way':
      return {
        title: named
          ? t('workflowExecution.close.repository.named.ignoredFile.title', branch)
          : t('workflowExecution.close.repository.ignoredFile.title'),
        line: t('workflowExecution.close.repository.ignoredFile.line'),
        paths: blocker.paths,
        count: blocker.count,
      };
    case 'project-config-changed':
      return {
        title: t('workflowExecution.close.repository.projectConfig.title'),
        line: named
          ? t('workflowExecution.close.repository.named.projectConfig.line', branch)
          : t('workflowExecution.close.repository.projectConfig.line'),
      };
    case 'specification-folder':
      return {
        title: t(`workflowExecution.close.repository.folder.${blocker.reason}.title`),
        line: t(`workflowExecution.close.repository.folder.${blocker.reason}.line`),
        paths: [blocker.path],
      };
    case 'target-behind-upstream':
      return {
        title: t('workflowExecution.close.repository.behindUpstream.title', {
          branch: blocker.branch,
        }),
        line: t('workflowExecution.close.repository.behindUpstream.line'),
      };
    case 'several-merge-bases':
      return {
        title: named
          ? t('workflowExecution.close.repository.named.severalMergeBases.title', branch)
          : t('workflowExecution.close.repository.severalMergeBases.title'),
        line: t('workflowExecution.close.repository.severalMergeBases.line'),
      };
    case 'already-merged':
      return {
        tone: 'info',
        title: named
          ? t('workflowExecution.close.repository.named.alreadyMerged.title', branch)
          : t('workflowExecution.close.repository.alreadyMerged.title'),
      };
    case 'merged-through-request':
      return {
        title: named
          ? t('workflowExecution.close.repository.named.throughRequest.title', branch)
          : t('workflowExecution.close.repository.throughRequest.title'),
        line: t('workflowExecution.close.repository.throughRequest.line'),
      };
  }
}

/** The files of a blocker, and the folder of their checkout to copy. */
function filesOf({ paths = [], count = paths.length, checkout }: Blocker): ReactNode {
  return paths.length > 0 ? (
    <>
      <PathList paths={paths} count={count} />
      {checkout === undefined ? null : <CheckoutPath workspaceId={checkout} />}
    </>
  ) : null;
}

/** What to show of `repository`; `only` when a single problem is all there is. */
function shownOf(repository: readonly RepositoryBlocker[]) {
  const shown = shownBlockers(repository);
  const attempts = shown.flatMap((blocker) =>
    blocker.kind === 'uncommitted-changes' ? (blocker.attempts ?? []) : [],
  );
  // The attempts' own files are not counted in their blocker: nothing else may be left of it.
  const others = shown.filter(
    (blocker) => blocker.kind !== 'uncommitted-changes' || blocker.count > 0,
  );

  return {
    attempts,
    others,
    only: others.length === 1 && attempts.length === 0 ? others[0] : undefined,
  };
}

interface RepositoryContext {
  /** The Specification is archived already; only the merge of its branch is stopped. */
  readonly archived: boolean;
  readonly specTitle: string;
  /** The integration branch, to name it; without it the texts say "the integration branch". */
  readonly targetBranch?: string;
  /** What the Specification's checkout is in the middle of, to name it. */
  readonly operation?: GitOperation | undefined;
}

/**
 * The status for the repository preconditions that keep a Close from starting. Only one: it is the
 * status, with what to do under it. More: `several` is, and each is a row of {@link RepositoryBlockers}.
 * A missing integration branch offers the candidates to choose from ({@link IntegrationBranchChoice}).
 */
export function repositoryStatus(
  t: TFunction,
  repository: readonly RepositoryBlocker[],
  several: string,
  context: RepositoryContext,
): DialogStatus {
  const { others, only } = shownOf(repository);
  if (!only) {
    return {
      title: others.length === 0 ? t('workflowExecution.close.uncommitted.title') : several,
    };
  }

  if (only.kind === 'integration-target-missing') {
    const none = only.candidates.length === 0 && only.otherBranches.length === 0;

    return {
      title: t('workflowExecution.close.repository.targetMissing.title'),
      detail: none
        ? t('workflowExecution.close.repository.targetMissing.noBranch')
        : t('workflowExecution.close.repository.targetMissing.line'),
      below: none ? null : <IntegrationBranchChoice blocker={only} specTitle={context.specTitle} />,
    };
  }

  const { tone, title, line, ...files } = describe(t, only, context);

  return {
    ...(tone ? { tone } : {}),
    title,
    detail: line,
    show: t('workflowExecution.close.showFiles'),
    behind: filesOf({ title, ...files }),
  };
}

/** The rows under {@link repositoryStatus}, with what to do behind each; none for a single problem. */
export function RepositoryBlockers({
  repository,
  pull,
  onRetried,
  onOpenRepository,
  ...context
}: RepositoryContext & {
  readonly repository: readonly RepositoryBlocker[];
  /**
   * For a local integration branch that is out of date: offered at its row, or in the footer when
   * nothing else is in the way ({@link RepositoryActions}).
   */
  readonly pull?: IntegrationPull | undefined;
  /** A failed commit was made, or the integration branch pulled: the Close is checked again. */
  readonly onRetried: () => void;
  /** Leaves the dialog for the Repository screen, where the unfinished Git operation is. */
  readonly onOpenRepository?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const { attempts, others, only } = shownOf(repository);
  if (only) {
    return only.kind === 'target-behind-upstream' ? pull?.notice : null;
  }

  return (
    <Rows>
      {attempts.map((attempt) => (
        <AgentCommitRow
          key={attempt.attemptId}
          attempt={attempt}
          namesTask={attempts.length > 1}
          onRetried={onRetried}
          onOpenRepository={onOpenRepository}
        />
      ))}
      {others.map((blocker, index) => {
        const key = `${blocker.kind}-${index}`;
        if (blocker.kind === 'integration-target-missing') {
          return (
            <Row
              key={key}
              name={t('workflowExecution.close.repository.targetMissing.title')}
              show={t('workflowExecution.close.repository.targetMissing.otherPlaceholder')}
            >
              <p>
                {blocker.candidates.length === 0 && blocker.otherBranches.length === 0
                  ? t('workflowExecution.close.repository.targetMissing.noBranch')
                  : t('workflowExecution.close.repository.targetMissing.line')}
              </p>
              <IntegrationBranchChoice blocker={blocker} specTitle={context.specTitle} />
            </Row>
          );
        }

        const described = describe(t, blocker, context);
        const pulls = blocker.kind === 'target-behind-upstream' ? pull : undefined;
        const files = filesOf(described);

        return (
          <Row
            key={key}
            name={described.title}
            show={
              files ? t('workflowExecution.close.showFiles') : t('workflowExecution.close.whatToDo')
            }
            action={pulls && pullAction(t, pulls, onRetried)}
            outcome={pulls?.notice}
          >
            {/* Pull says what to do itself. */}
            {pulls || (!described.line && !files) ? null : (
              <>
                {described.line ? <p>{described.line}</p> : null}
                {files}
              </>
            )}
          </Row>
        );
      })}
    </Rows>
  );
}
