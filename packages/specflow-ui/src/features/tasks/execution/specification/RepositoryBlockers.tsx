import { Fragment } from 'react';
import type { TFunction } from 'i18next';
import { AgentCommitFailedGroup } from './AgentCommitFailedGroup';
import { FilesBehindLink } from './close/FilesBehindLink';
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
    <FilesBehindLink
      text={
        blocker.checkout === 'specification'
          ? t('workflowExecution.close.repository.uncommitted.specification')
          : t('workflowExecution.close.repository.uncommitted.integrationTarget')
      }
      paths={blocker.paths.map(({ path }) => path)}
      count={blocker.count}
    >
      <CheckoutPath workspaceId={blocker.workspaceId} />
    </FilesBehindLink>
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
  targetBranch,
  pull,
}: {
  readonly blocker: RepositoryBlocker;
  readonly targetBranch?: string;
  readonly pull?: IntegrationPull | undefined;
}) {
  const { t } = useTranslation();
  const aboutTarget = (
    key: 'projectConfig' | 'conflict' | 'severalMergeBases' | 'alreadyMerged',
  ) =>
    targetBranch === undefined
      ? t(`workflowExecution.close.repository.${key}`)
      : t(`workflowExecution.close.repository.named.${key}`, { branch: targetBranch });

  switch (blocker.kind) {
    case 'integration-target-branch':
      return (
        <Group
          heading={t('workflowExecution.close.repository.targetBranch.title')}
          explanation={t('workflowExecution.close.repository.targetBranch.explanation', {
            expected: blocker.expectedBranch,
            branch: blocker.branch,
          })}
        />
      );
    case 'git-operation-in-progress':
      return (
        <FilesBehindLink
          text={
            blocker.checkout === 'specification'
              ? t('workflowExecution.close.repository.gitOperation.specification')
              : t('workflowExecution.close.repository.gitOperation.integrationTarget')
          }
        />
      );
    case 'branch-detached':
      return (
        <Group
          heading={t('workflowExecution.close.repository.detached.title')}
          explanation={t('workflowExecution.close.repository.detached.explanation', {
            checkout: checkoutName(t, blocker.checkout),
          })}
        />
      );
    case 'other-specification-changes':
      return (
        <FilesBehindLink
          text={t('workflowExecution.close.repository.otherSpecification')}
          paths={blocker.paths}
          count={blocker.count}
        />
      );
    case 'merge-conflict':
      return (
        <FilesBehindLink
          text={aboutTarget('conflict')}
          paths={blocker.paths}
          count={blocker.count}
        />
      );
    case 'project-config-changed':
      return <FilesBehindLink text={aboutTarget('projectConfig')} />;
    case 'specification-folder':
      return (
        <FilesBehindLink
          text={t(`workflowExecution.close.repository.folder.${blocker.reason}`)}
          paths={[blocker.path]}
        />
      );
    case 'target-behind-upstream':
      return pull ? (
        <>
          <FilesBehindLink
            text={t('workflowExecution.close.repository.behindUpstreamPull', {
              branch: blocker.branch,
            })}
          />
          {pull.notice}
        </>
      ) : (
        <FilesBehindLink
          text={t('workflowExecution.close.repository.behindUpstream', { branch: blocker.branch })}
        />
      );
    case 'several-merge-bases':
      return <FilesBehindLink text={aboutTarget('severalMergeBases')} />;
    case 'already-merged':
      return <FilesBehindLink text={aboutTarget('alreadyMerged')} />;
    // Rendered by {@link RepositoryBlockers}.
    case 'uncommitted-changes':
    case 'integration-target-missing':
      return null;
  }
}

/**
 * The repository preconditions that keep a Close from starting, as flat groups beside the workflow
 * ones: each says what holds the Close, why, and what to do in the repository; a missing
 * integration branch offers the candidates to choose from ({@link IntegrationBranchChoice}).
 */
export function RepositoryBlockers({
  repository,
  specTitle,
  targetBranch,
  pull,
  onRetried,
}: {
  readonly repository: readonly RepositoryBlocker[];
  readonly specTitle: string;
  /** The integration branch, to name it; without it the texts say "the integration branch". */
  readonly targetBranch?: string;
  /** Offered beside them, for a local integration branch that is out of date. */
  readonly pull?: IntegrationPull | undefined;
  /** An agent attempt's failed commit was made: the Close is checked again. */
  readonly onRetried: () => void;
}) {
  return (
    <div className="grid min-w-0 gap-5">
      {shownBlockers(repository).map((blocker, index) => {
        const key = `${blocker.kind}-${index}`;
        switch (blocker.kind) {
          case 'uncommitted-changes':
            return (
              <Fragment key={key}>
                {blocker.attempts && blocker.attempts.length > 0 ? (
                  <AgentCommitFailedGroup attempts={blocker.attempts} onRetried={onRetried} />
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
                pull={pull}
                {...(targetBranch !== undefined ? { targetBranch } : {})}
              />
            );
        }
      })}
    </div>
  );
}
