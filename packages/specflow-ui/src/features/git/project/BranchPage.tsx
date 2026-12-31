import { useMemo, type ReactNode } from 'react';
import { AppWorkspace, EmptyState, Icon, cn, useWorkspaceCapabilities } from '@nevo/ui';
import type { RepositoryBranchWorktree } from '@nevo/specflow-contracts/specs';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { message, type Message } from '../../../i18n/message';
import { textActionClassName } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
import type { NamedBranch } from '../read-model';
import {
  BranchContent,
  NamedBranchDialogs,
  Details,
  DetailBody,
  DetailHeader,
  RepositoryListBeside,
  SectionsLoading,
  columnsFor,
  useNamedBranchPage,
  useRepositorySelection,
  type NamedBranchPageState,
  type Selection,
} from '../repository';
import { isDeletedOnRemote } from './model/branchFacts';
import type { BranchEntry } from './model/branchWork';
import { ProjectRepositoryFrame } from './ProjectRepositoryFrame';

/** The column of the page and the changes beside it, as they will stand, until the project is read. */
export function BranchPageLoading({ of }: { readonly of: NamedBranch }) {
  const { supportsSplit, availableWidth } = useWorkspaceCapabilities();
  const shown = { kind: 'loading' } as const;

  return (
    <ProjectRepositoryFrame
      screen="branch"
      pane={{
        width: columnsFor(availableWidth).pageWidth,
        secondary: supportsSplit ? (
          <AppWorkspace.Secondary header={<DetailHeader of={of} shown={shown} />}>
            <DetailBody of={of} shown={shown} openKey={shown} onMovedBranch={() => undefined} />
          </AppWorkspace.Secondary>
        ) : null,
      }}
    >
      <SectionsLoading />
    </ProjectRepositoryFrame>
  );
}

function folderOf(checkout: RepositoryBranchWorktree | undefined): Message {
  if (!checkout) {
    return message('common.unknown');
  }

  if (checkout.state !== 'present') {
    return message(
      checkout.state === 'none'
        ? 'git.page.details.notCheckedOut'
        : 'git.page.details.worktreeMissing',
    );
  }

  const { kind, managed } = checkout.worktree;

  return message(
    kind === 'home'
      ? 'git.page.details.mainFolder'
      : managed
        ? 'git.page.details.worktreeOwn'
        : 'git.page.details.worktreeOther',
  );
}

/** The Specification that the branch leads to: the active one before an archived one. */
function specificationOf({ specifications }: BranchEntry['branch']) {
  const [found] = ['active', 'archive'].flatMap((location) =>
    specifications.filter(({ record }) => record?.location === location),
  );

  return (
    found?.record && {
      specId: found.specId,
      title: found.record.title,
      isArchived: found.record.location === 'archive',
    }
  );
}

/**
 * Under the name in line with it: what else is known of the branch, and its Specification. The ones that
 * are worked on in the main folder while it is on the integration branch are not that branch's own.
 */
function AboutBranch({
  entry,
  remote,
  checkout,
}: {
  /** Absent where the project's list does not reach to it. */
  readonly entry: BranchEntry | undefined;
  readonly remote: string | undefined;
  readonly checkout: RepositoryBranchWorktree | undefined;
}) {
  const { t } = useTranslation();
  const specification = entry && !entry.isIntegration && specificationOf(entry.branch);
  const facts = [
    entry && remote !== undefined && isDeletedOnRemote(entry, remote)
      ? t('git.project.branch.deleted', { remote })
      : undefined,
    checkout?.state === 'missing'
      ? t('git.project.branch.folderMissing', { name: checkout.worktree.name })
      : undefined,
  ].filter((fact) => fact !== undefined);

  return facts.length === 0 && !specification ? null : (
    <div className="grid min-w-0 justify-items-start gap-1 pl-[calc(var(--spacing-icon-md)+0.5rem)] text-body-sm text-content-secondary pointer-coarse:text-body-md">
      {facts.map((fact) => (
        <span key={fact} className="min-w-0 wrap-anywhere">
          {fact}
        </span>
      ))}
      {specification ? (
        <Link
          to="/specs/$specId"
          params={{ specId: specification.specId }}
          search={{ collection: specification.isArchived ? 'archive' : 'current' }}
          className={cn(
            textActionClassName,
            'inline-flex min-w-0 items-center gap-1 pointer-coarse:min-h-11',
          )}
        >
          <span className="min-w-0 wrap-anywhere">
            {t(
              specification.isArchived
                ? 'git.project.branch.archived'
                : 'git.project.branch.specification',
              { title: specification.title },
            )}
          </span>
          <Icon name="chevron-right" size="sm" aria-hidden="true" className="shrink-0" />
        </Link>
      ) : null}
    </div>
  );
}

/** An address of a branch that is not there, and the way to the ones that are. */
function UnknownBranch({ name }: { readonly name: string }) {
  const { t } = useTranslation();

  return (
    <ProjectRepositoryFrame screen="branch" isEmpty>
      <EmptyState
        variant="pane"
        icon={productIcons.repository}
        title={t('git.project.branch.unknown', { name })}
        description={t('git.project.branch.unknownText')}
        actions={
          <Link
            to="/repository/branches"
            className={cn(textActionClassName, 'text-body-sm pointer-coarse:text-body-md')}
          >
            {t('git.project.branch.toList')}
          </Link>
        }
      />
    </ProjectRepositoryFrame>
  );
}

function ShownBranch({
  page,
  about,
  inAddress,
  onSelect,
}: {
  readonly page: NamedBranchPageState;
  readonly about: ReactNode;
  readonly inAddress: Selection;
  readonly onSelect: (selection: Selection) => void;
}) {
  const selection = useRepositorySelection(page.model, page, inAddress, onSelect);
  const { shown, openKey, list, isSplit, pageWidth } = selection;
  const of = page.model.ref;

  return (
    <ProjectRepositoryFrame
      screen="branch"
      pane={{
        width: pageWidth,
        contentKey: list && !list.isBeside ? list.name : 'page',
        beside: list?.isBeside ? (
          <RepositoryListBeside page={page} selection={selection} />
        ) : undefined,
        secondary: isSplit ? (
          <AppWorkspace.Secondary header={<DetailHeader of={of} shown={shown} />}>
            <DetailBody of={of} shown={shown} openKey={openKey} onMovedBranch={page.readAgain} />
          </AppWorkspace.Secondary>
        ) : null,
      }}
    >
      <BranchContent
        page={page}
        selection={selection}
        parts={{
          head: about,
          details: <Details page={page} registered={{}} folder={folderOf(page.checkout)} />,
        }}
        dialogs={(onCloseAutoFocus, navigation) => (
          <NamedBranchDialogs
            page={page}
            navigation={navigation}
            onCloseAutoFocus={onCloseAutoFocus}
          />
        )}
      />
    </ProjectRepositoryFrame>
  );
}

/** The page of a branch by its name, of whoever made it: the Branch page of a Specification without it. */
export function ProjectBranchPage({
  of,
  entry,
  isIntegration,
  remote,
  inAddress,
  onSelect,
}: {
  /** Keep the object while the branch is the same. */
  readonly of: NamedBranch;
  readonly entry: BranchEntry | undefined;
  readonly isIntegration: boolean;
  /** The name of the project's remote. */
  readonly remote: string | undefined;
  readonly inAddress: Selection;
  readonly onSelect: (selection: Selection) => void;
}) {
  const listed = useMemo(() => ({ isIntegration }), [isIntegration]);
  const page = useNamedBranchPage(of, listed, {
    // There is no CI/CD page to open: it is shown here.
    onOpenPullRequest: (number) => onSelect({ show: 'pull', item: String(number) }),
  });

  return page.isUnknown ? (
    <UnknownBranch name={of.branch} />
  ) : (
    <ShownBranch
      page={page}
      about={<AboutBranch entry={entry} remote={remote} checkout={page.checkout} />}
      inAddress={inAddress}
      onSelect={onSelect}
    />
  );
}
