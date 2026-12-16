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
  Collapsible,
} from '@nevo/ui';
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
          {shown.length > 0 ? (
            <Collapsible density="inline" className="text-body-sm text-content-secondary">
              <Collapsible.Trigger>
                {t('workflowExecution.work.viewFiles', { count })}
              </Collapsible.Trigger>
              <Collapsible.Content>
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
              </Collapsible.Content>
            </Collapsible>
          ) : null}
          {error !== undefined ? <WorkflowRefusalAlert error={error} /> : null}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="secondary" disabled={pending}>
              {t('common.cancel')}
            </Button>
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
