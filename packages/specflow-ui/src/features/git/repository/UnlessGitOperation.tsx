import type { ReactNode } from 'react';
import { cn } from '@nevo/ui';
import { GitOperationText, useGitOperationHolding, type CheckoutAction } from '../read-model';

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
