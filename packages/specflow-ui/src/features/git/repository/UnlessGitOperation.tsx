import type { ReactNode } from 'react';
import type { GitOperation } from '@nevo/specflow-contracts/documents';
import { useNavigate } from '@tanstack/react-router';
import { cn } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { TextAction } from '../../../shared/actions';
import { gitOperationKey, useGitOperationHolding, type CheckoutAction } from '../read-model';

/**
 * An action in the checkout (`children`; a commit or its retry unless `action` says otherwise).
 * While a Git operation holds it, the operation and the way to the Repository screen stand in its
 * place.
 */
export function UnlessGitOperation({
  specId,
  action = 'commit',
  className,
  children,
}: {
  readonly specId: string;
  readonly action?: CheckoutAction;
  /** Places the line, where the button it stands for stands elsewhere than the text above. */
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const operation = useGitOperationHolding(specId, action);

  return operation ? (
    <GitOperationLine specId={specId} operation={operation} className={className} />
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

function OpenRepository({
  specId,
  onOpen,
}: {
  readonly specId: string;
  readonly onOpen: (() => void) | undefined;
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

/** {@link GitOperationText} as the plain line that stands in place of an action, beside its buttons. */
export function GitOperationLine({
  className,
  ...text
}: Parameters<typeof GitOperationText>[0] & { readonly className?: string | undefined }) {
  return (
    <span
      className={cn('block self-center text-body-sm text-content-secondary', className)}
      data-git-operation=""
    >
      <GitOperationText {...text} />
    </span>
  );
}
