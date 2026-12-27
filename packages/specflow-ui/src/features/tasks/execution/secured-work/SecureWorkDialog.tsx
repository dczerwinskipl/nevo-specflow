import { useTranslation } from 'react-i18next';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  DialogDismiss,
} from '@nevo/ui';
import { Details } from '../../../../shared/actions';
import { WorkflowRefusalAlert } from '../WorkflowRefusalAlert';
import type { SecureDisposition } from '../agent/switchAgent';

const SHOWN = 10;

/**
 * The owner's confirmation of a stash (set-aside) or a discard (ADR 0037): its consequence in one
 * line (recoverable with Restore; a stash blocks Close, a discard is deleted when the Specification
 * closes) and the agent's files behind View files. Only a discard is destructive.
 */
export function SecureWorkDialog({
  disposition,
  open,
  onOpenChange,
  title,
  count,
  paths,
  confirmLabel,
  pending,
  error,
  specId,
  onConfirm,
}: {
  readonly disposition: SecureDisposition;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  /** The agent's files the set-aside or discard sets back. */
  readonly count: number;
  /** Their first paths, as the projection names them. */
  readonly paths: readonly string[];
  readonly confirmLabel: string;
  readonly pending: boolean;
  readonly error?: unknown;
  /** Its refusals lead to the Repository screen of this Specification. */
  readonly specId?: string | undefined;
  readonly onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const setAside = disposition === 'set-aside';
  const shown = paths.slice(0, SHOWN);
  const more = Math.max(0, count - shown.length);

  return (
    <AlertDialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>
            {setAside
              ? t('workflowExecution.work.setAsideDialog.recoverable')
              : t('workflowExecution.work.discardDialog.recoverable')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-3">
          {error !== undefined ? (
            <WorkflowRefusalAlert inDialog error={error} specId={specId} />
          ) : null}
          {shown.length > 0 ? (
            <Details label={t('workflowExecution.work.viewFiles', { count })}>
              <ul className="grid gap-0.5 font-mono text-body-sm text-content-secondary">
                {shown.map((path) => (
                  <li key={path} className="break-all">
                    {path}
                  </li>
                ))}
                {more > 0 ? (
                  <li className="font-sans text-content-muted">
                    {t('workflowExecution.work.more', { count: more })}
                  </li>
                ) : null}
              </ul>
            </Details>
          ) : null}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <DialogDismiss disabled={pending}>{t('common.cancel')}</DialogDismiss>
          </AlertDialogCancel>
          <Button
            variant={setAside ? 'primary' : 'destructive'}
            onClick={onConfirm}
            disabled={pending}
            aria-busy={pending}
          >
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
