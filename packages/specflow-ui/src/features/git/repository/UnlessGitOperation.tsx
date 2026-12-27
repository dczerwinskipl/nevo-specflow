import type { ReactNode } from 'react';
import type { GitOperation } from '@nevo/specflow-contracts/documents';
import { useNavigate } from '@tanstack/react-router';
import { cn } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { TextAction } from '../../../shared/actions';
import { gitOperationKey, useGitOperationHolding, type CheckoutAction } from '../read-model';

/**
 * An `sm` button for an action in the checkout (a commit or its retry unless `action` says otherwise).
 * While a Git operation holds it, the operation and the way to the Repository screen stand in its
 * place.
 */
export function UnlessGitOperation({
  specId,
  action = 'commit',
  children,
}: {
  readonly specId: string;
  readonly action?: CheckoutAction;
  readonly children: ReactNode;
}) {
  const operation = useGitOperationHolding(specId, action);

  return operation ? (
    <GitOperationLine specId={specId} operation={operation} size="sm" />
  ) : (
    children
  );
}

/** "Rebase in progress · Open repository", in the text around it (inside a sentence or a status). */
export function GitOperationText({
  specId,
  operation,
  onOpenRepository,
}: {
  /** Absent for a Session of no Specification: there is no Repository screen to open. */
  readonly specId?: string | undefined;
  readonly operation: Partial<GitOperation> | undefined;
  /** What a dialog does instead of only navigating (it closes first). */
  readonly onOpenRepository?: (() => void) | undefined;
}) {
  const { t } = useTranslation();

  return (
    <>
      {t(gitOperationKey(operation))}
      {specId === undefined ? null : (
        <>
          {' · '}
          <OpenRepository specId={specId} onOpen={onOpenRepository} />
        </>
      )}
    </>
  );
}

/** The link to the Repository screen of a Specification, in the text around it. */
export function OpenRepository({
  specId,
  onOpen,
}: {
  readonly specId: string;
  readonly onOpen?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const collection = useApplicationCollection();

  return (
    <TextAction
      onClick={
        onOpen ??
        (() =>
          void navigate({
            to: '/specs/$specId/repository',
            params: { specId },
            search: { collection },
          }))
      }
    >
      {t('git.repository.openRepository')}
    </TextAction>
  );
}

/**
 * {@link GitOperationText} as the plain line that stands in place of an action: as tall as the button
 * it replaces (`size`), so nothing around it moves when the operation ends.
 */
export function GitOperationLine({
  size,
  className,
  ...text
}: Parameters<typeof GitOperationText>[0] & {
  readonly size?: 'sm' | 'md' | undefined;
  readonly className?: string | undefined;
}) {
  return (
    <span
      className={cn(
        'flex min-w-0 items-center text-body-sm text-content-secondary',
        size === 'md' && 'min-h-control-height-default',
        size === 'sm' && 'min-h-control-height-compact',
        className,
      )}
      data-git-operation=""
    >
      <span className="min-w-0">
        <GitOperationText {...text} />
      </span>
    </span>
  );
}
