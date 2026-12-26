import type { ReactElement } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import {
  Button,
  Collapsible,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogDismiss,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineNote,
  Typography,
} from '@nevo/ui';
import { focusInitial } from '../focusInitial';
import { WorkflowRefusalAlert } from '../WorkflowRefusalAlert';

const MONO = 'font-mono text-content-primary [overflow-wrap:anywhere]';
const PATHS_SHOWN = 5;

export interface TakeOverDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly stepTitle: string;
  /** The number of the attempt the owner's own starts as. */
  readonly nextAttempt: number;
  /**
   * The files the agent left uncommitted, as the checkout's Git state names the attempt's work
   * (they stay); `undefined` while it is not known (not read yet, unreadable, or Git off): then the
   * dialog names no files and does not claim there are none.
   */
  readonly paths: readonly string[] | undefined;
  /** Nothing here knows how the agent was started: it may still run in another clone. */
  readonly mayRunElsewhere?: boolean;
  /** The agent's Session, as a link (struck through when it no longer exists). */
  readonly session: ReactElement;
  /** `session` is the Session's title; false: it is not known, and the sentence names none. */
  readonly sessionNamed: boolean;
  readonly sessionGone: boolean;
  readonly pending: boolean;
  readonly error: unknown;
  readonly onConfirm: () => void;
}

/**
 * Take over a stopped agent's attempt: the agent's attempt ends as taken over and the owner's own
 * starts. Nothing the agent wrote is undone or committed; the dialog lists what stays.
 */
export function TakeOverDialog({
  open,
  onOpenChange,
  stepTitle,
  nextAttempt,
  paths,
  mayRunElsewhere = false,
  session,
  sessionNamed,
  sessionGone,
  pending,
  error,
  onConfirm,
}: TakeOverDialogProps) {
  const { t } = useTranslation();
  const shown = (paths ?? []).slice(0, PATHS_SHOWN);
  const more = (paths?.length ?? 0) - shown.length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('common.close')} onOpenAutoFocus={focusInitial}>
        <DialogHeader>
          <DialogTitle>
            {t('workflowExecution.agentAttempt.takeOverDialog.title', { step: stepTitle })}
          </DialogTitle>
          <DialogDescription>
            {t('workflowExecution.agentAttempt.takeOverDialog.description', {
              attempt: nextAttempt,
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="grid gap-6">
            {error ? <WorkflowRefusalAlert inDialog error={error} /> : null}
            {mayRunElsewhere ? (
              <InlineNote tone="attention" {...(error ? { icon: null } : {})}>
                {t('workflowExecution.agentAttempt.takeOverDialog.elsewhere')}
              </InlineNote>
            ) : null}
            {shown.length > 0 ? (
              <InlineNote
                icon={null}
                title={t('workflowExecution.agentAttempt.takeOverDialog.staysFiles', {
                  count: shown.length + more,
                })}
                details={
                  <Collapsible density="inline" className="text-content-secondary">
                    <Collapsible.Trigger>
                      {t('switchAgent.dialog.detailsSummary', {
                        parts: t('switchAgent.dialog.detailsFiles', {
                          count: shown.length + more,
                        }),
                      })}
                    </Collapsible.Trigger>
                    <Collapsible.Content>
                      <div className="grid gap-2">
                        <p>{t('workflowExecution.agentAttempt.takeOverDialog.staysBody')}</p>
                        <ul className="grid list-disc gap-0.5 pl-5 marker:text-content-muted">
                          {shown.map((path) => (
                            <li key={path} className={MONO}>
                              {path}
                            </li>
                          ))}
                          {more > 0 ? (
                            <li className="list-none text-content-muted">
                              {t('workflowExecution.agent.blocker.dirty.more', { count: more })}
                            </li>
                          ) : null}
                        </ul>
                      </div>
                    </Collapsible.Content>
                  </Collapsible>
                }
              />
            ) : (
              <InlineNote
                icon={null}
                title={t('workflowExecution.agentAttempt.takeOverDialog.stays')}
              >
                {paths === undefined
                  ? t('workflowExecution.agentAttempt.takeOverDialog.staysBodyUnlisted')
                  : t('workflowExecution.agentAttempt.takeOverDialog.noFiles')}
              </InlineNote>
            )}
            <Typography as="p" variant="body-sm" className="text-content-secondary [&_a]:underline">
              <Trans
                i18nKey={`workflowExecution.agentAttempt.takeOverDialog.${
                  sessionGone
                    ? sessionNamed
                      ? 'sessionGone'
                      : 'unnamedSessionGone'
                    : sessionNamed
                      ? 'session'
                      : 'unnamedSession'
                }`}
                components={{ session }}
              />
            </Typography>
          </div>
        </DialogBody>
        <DialogFooter>
          <DialogDismiss data-initial-focus="" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </DialogDismiss>
          <Button onClick={onConfirm} disabled={pending} aria-busy={pending}>
            {pending
              ? t('workflowExecution.agentAttempt.takingOver')
              : t('workflowExecution.agentAttempt.takeOver')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
