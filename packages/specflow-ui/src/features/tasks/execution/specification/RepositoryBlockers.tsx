import { Fragment } from 'react';
import type { TFunction } from 'i18next';
import { AgentCommitFailedGroup } from './AgentCommitFailedGroup';
import { BlockerFact } from './close/BlockerFact';
import { shownBlockers } from './close/RepositoryActions';
import { Group, MONO } from './CloseGroup';
import { useTranslation } from 'react-i18next';
import { InlineNote } from '@nevo/ui';
import type { UncommittedHoldDetails } from '@nevo/specflow-contracts/documents';
import type { RepositoryBlocker } from '@nevo/specflow-contracts/specs';
import type { IntegrationPull } from '../../../git';
import { useWorkspaces } from '../../../workspaces/read-model';
import { TextAction } from '../../../../shared/actions';
import { CopyAction } from './CopyAction';
import { IntegrationBranchChoice } from './IntegrationBranchChoice';

type Checkout = 'specification' | 'integration-target';
type Uncommitted = Extract<RepositoryBlocker, { kind: 'uncommitted-changes' }>;

const checkoutName = (t: TFunction, checkout: Checkout) =>
  checkout === 'specification'
    ? t('workflowExecution.close.repository.checkout.specification')
    : t('workflowExecution.close.repository.checkout.integrationTarget');

/**
 * Files not committed in a checkout the Close needs clean; behind the link, the files and the folder
 * of the checkout to copy (when it can be read).
 */
function UncommittedFiles({ blocker }: { readonly blocker: Uncommitted }) {
  const { t } = useTranslation();

  return (
    <BlockerFact
      title={
        blocker.checkout === 'specification'
          ? t('workflowExecution.close.repository.uncommitted.specification.title')
          : t('workflowExecution.close.repository.uncommitted.integrationTarget.title')
      }
      detail={
        blocker.checkout === 'specification'
          ? t('workflowExecution.close.repository.uncommitted.specification.line')
          : t('workflowExecution.close.repository.uncommitted.integrationTarget.line')
      }
      paths={blocker.paths.map(({ path }) => path)}
      count={blocker.count}
    >
      <CheckoutPath workspaceId={blocker.workspaceId} />
    </BlockerFact>
  );
}

/**
 * The risk of the way out SpecFlow does not offer: commit first; discarding outside SpecFlow (git
 * restore, git clean) loses the files for good.
 */
function DiscardWarning() {
  const { t } = useTranslation();

  return (
    <InlineNote tone="attention">
      <strong className="font-medium">
        {t('workflowExecution.close.repository.uncommitted.discardWarningLead')}
      </strong>{' '}
      {t('workflowExecution.close.repository.uncommitted.discardWarning')}
    </InlineNote>
  );
}

/**
 * The files SpecFlow wrote and did not commit that hold a Close (`DOCUMENT_COMMITS_PENDING`,
 * `commit-uncommitted`): per owner, which Specification (its title, "this specification" for the one
 * being closed) or the installed definitions, and its files (at most eight, then "and N more"), with
 * the discard warning. The sentence above says why and how to resolve it.
 */
export function UncommittedOwners({
  hold,
  specId,
  onOpenSpecification,
  onRetried,
  ownerLead,
}: {
  /** The sentence that says how to commit the owners' files, shown in each owner's group. */
  readonly ownerLead?: string;
  readonly hold: UncommittedHoldDetails;
  /** The Specification being closed. */
  readonly specId: string;
  /** Opens another owner Specification's Overview: its name is then a link. */
  readonly onOpenSpecification?: (specId: string) => void;
  /** An agent attempt's failed commit was made: the Close is checked again. */
  readonly onRetried: () => void;
}) {
  const { t } = useTranslation();
  if (hold.owners.length === 0 && (hold.attempts?.length ?? 0) === 0) {
    return null;
  }

  const ownerName = (owner: UncommittedHoldDetails['owners'][number]) =>
    owner.kind === 'definitions'
      ? t('workflowExecution.close.repository.uncommitted.ownerDefinitions')
      : owner.title === undefined
        ? t('workflowExecution.close.repository.uncommitted.ownerUnknownSpecification', {
            id: owner.specId.slice(0, 8),
          })
        : owner.specId === specId
          ? t('workflowExecution.close.repository.uncommitted.ownerThisSpecification', {
              title: owner.title,
            })
          : owner.title;

  return (
    <div className="grid min-w-0 gap-4">
      {hold.attempts && hold.attempts.length > 0 ? (
        <AgentCommitFailedGroup attempts={hold.attempts} onRetried={onRetried} />
      ) : null}
      {hold.owners.map((owner, index) => {
        const more = owner.count - owner.paths.length;

        return (
          <Group
            key={owner.kind === 'definitions' ? `definitions-${index}` : owner.specId}
            heading={t('workflowExecution.exit.groupHeading', {
              title: ownerName(owner),
              count: owner.count,
            })}
            {...(ownerLead ? { explanation: ownerLead } : {})}
            {...(owner.kind === 'specification' && owner.specId !== specId && onOpenSpecification
              ? {
                  headingContent: (
                    <>
                      <TextAction onClick={() => onOpenSpecification(owner.specId)}>
                        {ownerName(owner)}
                      </TextAction>
                      {t('workflowExecution.exit.groupCount', { count: owner.count })}
                    </>
                  ),
                }
              : {})}
          >
            <ul className="grid list-disc gap-0.5 pl-5 text-body-sm marker:text-content-muted">
              {owner.paths.map((path) => (
                <li key={path} className={MONO}>
                  {path}
                </li>
              ))}
              {more > 0 ? (
                <li className="list-none text-content-muted">
                  {t('workflowExecution.exit.more', { count: more })}
                </li>
              ) : null}
            </ul>
          </Group>
        );
      })}
      {hold.owners.length > 0 ? <DiscardWarning /> : null}
    </div>
  );
}

/**
 * Where the checkout is, with Copy path: its path comes from the registered workspaces
 * (`GET /api/workspaces`, `workspace.view`), never from the Close refusal. Without that read (no
 * capability, or it failed) the sentence above names the checkout and there is nothing to copy.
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
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-body-sm">
      <span className={MONO}>{workspace.path}</span>
      <CopyAction text={workspace.path} label={t('workflowExecution.close.repository.copyPath')} />
    </div>
  );
}

function SimpleBlocker({
  blocker,
  archived,
  targetBranch,
  pull,
  onPulled,
}: {
  readonly blocker: RepositoryBlocker;
  readonly archived: boolean;
  readonly targetBranch?: string;
  readonly pull?: IntegrationPull | undefined;
  /** Given where the footer does not offer the pull. */
  readonly onPulled?: () => void;
}) {
  const { t } = useTranslation();
  const named = targetBranch !== undefined;
  const branch = { branch: targetBranch ?? '' };

  switch (blocker.kind) {
    case 'integration-target-branch':
      return (
        <BlockerFact
          title={t('workflowExecution.close.repository.targetBranch.title')}
          detail={t('workflowExecution.close.repository.targetBranch.explanation', {
            expected: blocker.expectedBranch,
            branch: blocker.branch,
          })}
        />
      );
    case 'git-operation-in-progress':
      return blocker.checkout === 'specification' ? (
        <BlockerFact
          title={t('workflowExecution.close.repository.gitOperation.specification.title')}
          detail={t('workflowExecution.close.repository.gitOperation.specification.line')}
        />
      ) : (
        <BlockerFact
          title={t('workflowExecution.close.repository.gitOperation.integrationTarget.title')}
          detail={t('workflowExecution.close.repository.gitOperation.integrationTarget.line')}
        />
      );
    case 'branch-detached':
      return (
        <BlockerFact
          title={t('workflowExecution.close.repository.detached.title')}
          detail={t('workflowExecution.close.repository.detached.explanation', {
            checkout: checkoutName(t, blocker.checkout),
          })}
        />
      );
    case 'other-specification-changes':
      return (
        <BlockerFact
          title={t('workflowExecution.close.repository.otherSpecification')}
          paths={blocker.paths}
          count={blocker.count}
        />
      );
    case 'merge-conflict':
      return (
        <BlockerFact
          title={
            archived
              ? t('workflowExecution.close.repository.archivedConflict.title')
              : named
                ? t('workflowExecution.close.repository.named.conflict.title', branch)
                : t('workflowExecution.close.repository.conflict.title')
          }
          detail={
            archived
              ? t('workflowExecution.close.repository.archivedConflict.line')
              : t('workflowExecution.close.repository.conflict.line')
          }
          paths={blocker.paths}
          count={blocker.count}
        />
      );
    case 'project-config-changed':
      return (
        <BlockerFact
          title={t('workflowExecution.close.repository.projectConfig.title')}
          detail={
            named
              ? t('workflowExecution.close.repository.named.projectConfig.line', branch)
              : t('workflowExecution.close.repository.projectConfig.line')
          }
        />
      );
    case 'specification-folder':
      return (
        <BlockerFact
          title={t(`workflowExecution.close.repository.folder.${blocker.reason}.title`)}
          detail={t(`workflowExecution.close.repository.folder.${blocker.reason}.line`)}
          paths={[blocker.path]}
        />
      );
    case 'target-behind-upstream':
      return (
        <>
          <BlockerFact
            title={t('workflowExecution.close.repository.behindUpstream.title', {
              branch: blocker.branch,
            })}
            detail={t('workflowExecution.close.repository.behindUpstream.line')}
            action={
              pull && onPulled ? (
                <TextAction
                  className="text-body-sm"
                  disabled={pull.pending}
                  aria-busy={pull.pending || undefined}
                  onClick={() => pull.send(onPulled)}
                >
                  {pull.pending ? t('git.remote.pulling') : t('git.remote.pull')}
                </TextAction>
              ) : undefined
            }
          />
          {pull?.notice}
        </>
      );
    case 'several-merge-bases':
      return (
        <BlockerFact
          title={
            named
              ? t('workflowExecution.close.repository.named.severalMergeBases.title', branch)
              : t('workflowExecution.close.repository.severalMergeBases.title')
          }
          detail={t('workflowExecution.close.repository.severalMergeBases.line')}
        />
      );
    case 'already-merged':
      return (
        <BlockerFact
          tone="info"
          title={
            named
              ? t('workflowExecution.close.repository.named.alreadyMerged.title', branch)
              : t('workflowExecution.close.repository.alreadyMerged.title')
          }
        />
      );
    // Rendered by {@link RepositoryBlockers}.
    case 'uncommitted-changes':
    case 'integration-target-missing':
      return null;
  }
}

/**
 * The repository preconditions that keep a Close from starting, a row each: what holds the Close and
 * what to do. A missing integration branch offers the candidates to choose from ({@link IntegrationBranchChoice}).
 */
export function RepositoryBlockers({
  repository,
  archived = false,
  specTitle,
  targetBranch,
  pull,
  onRetried,
}: {
  readonly repository: readonly RepositoryBlocker[];
  /** The Specification is archived already; only the merge of its branch is stopped. */
  readonly archived?: boolean;
  readonly specTitle: string;
  /** The integration branch, to name it; without it the texts say "the integration branch". */
  readonly targetBranch?: string;
  /**
   * For a local integration branch that is out of date: offered at its row, or in the footer when
   * nothing else is in the way ({@link RepositoryActions}).
   */
  readonly pull?: IntegrationPull | undefined;
  /** A failed commit was made, or the integration branch pulled: the Close is checked again. */
  readonly onRetried: () => void;
}) {
  const shown = shownBlockers(repository);

  return (
    <div className="grid min-w-0 gap-5">
      {shown.map((blocker, index) => {
        const key = `${blocker.kind}-${index}`;
        switch (blocker.kind) {
          case 'uncommitted-changes':
            return (
              <Fragment key={key}>
                {blocker.attempts && blocker.attempts.length > 0 ? (
                  <AgentCommitFailedGroup
                    asStatus
                    attempts={blocker.attempts}
                    onRetried={onRetried}
                  />
                ) : null}
                {/* The attempts' own files are not counted here: nothing else may be left. */}
                {blocker.count > 0 ? <UncommittedFiles blocker={blocker} /> : null}
              </Fragment>
            );
          case 'integration-target-missing':
            return <IntegrationBranchChoice key={key} blocker={blocker} specTitle={specTitle} />;
          default:
            return (
              <SimpleBlocker
                key={key}
                blocker={blocker}
                archived={archived}
                pull={pull}
                {...(shown.length > 1 ? { onPulled: onRetried } : {})}
                {...(targetBranch !== undefined ? { targetBranch } : {})}
              />
            );
        }
      })}
    </div>
  );
}
