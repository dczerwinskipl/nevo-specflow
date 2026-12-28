import { useState } from 'react';
import type { TFunction } from 'i18next';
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
  Typography,
} from '@nevo/ui';
import type { SecuredWork } from '@nevo/specflow-contracts/workflow';
import { formatRelativeTime, useNow } from '../../../../shared/operations/panel/relativeTime';
import type { WorkflowSubjectRef } from '../api';
import { useNowStale } from '../now/nowStale';
import { RowCommands, type RowCommand } from '../now/TaskWorkRow';
import { WorkflowRefusalAlert } from '../WorkflowRefusalAlert';
import { useSecuredWork } from './securedWork';

const MONO = 'font-mono text-body-sm';
const SHOWN = 3;

/**
 * The subject's set-aside and discarded work (ADR 0037) under the Now block: each attempt's work the
 * owner set aside (kept until it is restored or dropped; it blocks Close) or discarded (kept until
 * it is dropped or the Specification closes). One button: Restore
 * (its files come back when the step next starts with an agent, before the agent runs); Drop… and a
 * Restore that cannot apply (with why) in the row's `⋯`. Nothing while there is none; one line when
 * the list could not be read, whole or in part, because Restore and Drop are offered only here.
 */
export function SecuredWorkNote({ subject }: { readonly subject: WorkflowSubjectRef }) {
  const { t } = useTranslation();
  const { list, restore, drop } = useSecuredWork(subject);
  const [dropping, setDropping] = useState<SecuredWork>();
  const items = list.data?.items ?? [];
  // A refresh helps when the request failed, not when the Engine cannot read some of the work.
  const unread = list.data?.unreadable
    ? t('workflowExecution.work.someUnreadable')
    : list.data === undefined && list.isError
      ? t('workflowExecution.work.unreadable')
      : undefined;
  const unreadLine = unread ? (
    <Typography as="p" variant="body-sm" className="text-content-secondary" role="status">
      {unread}
    </Typography>
  ) : null;
  if (items.length === 0) {
    return unreadLine;
  }

  const setAside = items.filter((item) => item.disposition === 'set-aside').length;

  return (
    <section className="grid gap-2" aria-labelledby="secured-work-heading" data-secured-work="">
      <Typography as="h3" variant="label-sm" id="secured-work-heading">
        {setAside === items.length
          ? t('workflowExecution.work.setAside.heading')
          : setAside === 0
            ? t('workflowExecution.work.discarded.heading')
            : t('workflowExecution.work.secured.heading')}
      </Typography>
      <ul className="grid gap-3">
        {items.map((item) => (
          <SecuredWorkRow
            key={item.attemptId}
            item={item}
            restoring={restore.isPending && restore.variables === item.attemptId}
            busy={restore.isPending || drop.isPending}
            onRestore={() => restore.mutate(item.attemptId)}
            onDrop={() => {
              drop.reset();
              setDropping(item);
            }}
          />
        ))}
      </ul>
      {unreadLine}
      {restore.isError ? <WorkflowRefusalAlert error={restore.error} /> : null}
      <AlertDialog
        open={dropping !== undefined}
        onOpenChange={(open) => !open && !drop.isPending && setDropping(undefined)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {dropping?.disposition === 'set-aside'
                ? t('workflowExecution.work.dropDialog.titleSetAside', {
                    step: dropping.stepTitle,
                    attempt: dropping.attempt,
                  })
                : t('workflowExecution.work.dropDialog.title', {
                    step: dropping?.stepTitle ?? '',
                    attempt: dropping?.attempt ?? 0,
                  })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('workflowExecution.work.dropDialog.body', { count: dropping?.count ?? 0 })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {drop.isError ? <WorkflowRefusalAlert inDialog error={drop.error} /> : null}
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <DialogDismiss disabled={drop.isPending}>{t('common.cancel')}</DialogDismiss>
            </AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={drop.isPending}
              aria-busy={drop.isPending}
              onClick={() =>
                dropping &&
                drop.mutate(dropping.attemptId, { onSuccess: () => setDropping(undefined) })
              }
            >
              {t('workflowExecution.work.drop')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function SecuredWorkRow({
  item,
  restoring,
  busy,
  onRestore,
  onDrop,
}: {
  readonly item: SecuredWork;
  readonly restoring: boolean;
  readonly busy: boolean;
  readonly onRestore: () => void;
  readonly onDrop: () => void;
}) {
  const { t, i18n } = useTranslation();
  const stale = useNowStale();
  const now = useNow();
  const { restore } = item;
  const restoreCommand: RowCommand | undefined =
    restore.kind === 'requested'
      ? undefined
      : {
          id: 'restore',
          label: t('workflowExecution.work.restore'),
          icon: 'undo',
          onPress: onRestore,
          act: true,
          busy: restoring,
          disabled: busy || restore.kind === 'unavailable',
          ...(restore.kind === 'unavailable'
            ? { inMenu: true, hint: restoreUnavailableHint(t, restore) }
            : {}),
        };
  const commands: RowCommand[] = [
    ...(restoreCommand ? [restoreCommand] : []),
    {
      id: 'drop',
      label: t('workflowExecution.work.dropAction'),
      icon: 'trash',
      onPress: onDrop,
      act: true,
      disabled: busy,
      inMenu: true,
    },
  ];
  const shown = item.paths.slice(0, SHOWN);
  const ago = formatRelativeTime(item.at, now, i18n.language) ?? '';

  return (
    <li
      className="grid gap-1"
      data-secured-work-item={restore.kind}
      data-secured-work-disposition={item.disposition}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <Typography as="p" variant="body-sm" className="min-w-0 text-content-primary">
          {item.disposition === 'set-aside'
            ? t('workflowExecution.work.setAside.line', {
                step: item.stepTitle,
                attempt: item.attempt,
                count: item.count,
                ago,
              })
            : t('workflowExecution.work.discarded.line', {
                step: item.stepTitle,
                attempt: item.attempt,
                count: item.count,
                ago,
              })}
        </Typography>
        <div className="flex shrink-0 items-center gap-2">
          <RowCommands commands={commands} primary={false} stale={stale} />
        </div>
      </div>
      {shown.length > 0 ? (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          <span className={MONO}>{shown.join(', ')}</span>
          {item.count > shown.length
            ? ` ${t('workflowExecution.work.more', { count: item.count - shown.length })}`
            : null}
        </Typography>
      ) : null}
      <Typography as="p" variant="body-sm" className="text-content-secondary" role="status">
        {restore.kind === 'requested'
          ? t('workflowExecution.work.discarded.requested', { step: item.stepTitle })
          : restore.kind === 'unavailable'
            ? restoreUnavailableText(t, restore, item.stepTitle)
            : item.disposition === 'set-aside'
              ? t('workflowExecution.work.setAside.kept')
              : t('workflowExecution.work.discarded.kept')}
      </Typography>
    </li>
  );
}

type Unavailable = Extract<SecuredWork['restore'], { kind: 'unavailable' }>;
type T = TFunction;

/** Why Restore cannot apply now, short, on the disabled `⋯` item's second line. */
function restoreUnavailableHint(t: T, restore: Unavailable): string {
  switch (restore.reason) {
    case 'files':
      return t('workflowExecution.work.restoreHint.files');
    case 'not-next-step':
      return t('workflowExecution.work.restoreHint.notNextStep');
    case 'restore-waiting':
      return t('workflowExecution.work.restoreHint.restoreWaiting');
    case 'run-unreadable':
      return t('workflowExecution.work.restoreHint.runUnreadable');
  }
}

/**
 * Why Restore cannot apply now, in the row: what blocks it, why, and what to do, naming the files
 * when the refusal does.
 */
function restoreUnavailableText(t: T, restore: Unavailable, step: string): string {
  switch (restore.reason) {
    case 'files': {
      const paths = restore.paths ?? [];

      return paths.length > 0
        ? t('workflowExecution.work.restoreRefused.paths', {
            paths: paths.slice(0, SHOWN).join(', '),
            count: paths.length,
          })
        : restore.code === 'WORKFLOW_WORK_RESTORE_REFUSED'
          ? t('workflowExecution.work.restoreRefused.body')
          : t('workflowExecution.work.restoreRefused.engine', { message: restore.message });
    }

    case 'not-next-step':
      return t('workflowExecution.work.restoreRefused.notNextStep', { step });
    case 'restore-waiting':
      return t('workflowExecution.work.restoreRefused.restoreWaiting');
    case 'run-unreadable':
      return t('workflowExecution.work.restoreRefused.runUnreadable');
  }
}
