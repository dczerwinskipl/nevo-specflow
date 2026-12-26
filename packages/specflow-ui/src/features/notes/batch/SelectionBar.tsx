import { useTranslation } from 'react-i18next';
import { Button, IconButton, Menu, MenuContent, MenuItem, MenuTrigger, Typography } from '@nevo/ui';
import { AGENT_NOTE_BATCH_MAX } from '@nevo/specflow-contracts/documents';
import { CheckoutBusyNote } from '../decisions/CheckoutBusyNote';
import type { CheckoutBusy } from '../decisions/decisionRequests';
import type { NotesDialogKind } from './NotesDialog';
import type { NoteSelection } from './noteSelection';

/**
 * What can be done with the ticked notes at once, under the list while any is ticked. Notes that
 * wait for the owner's decision are left out of every action; with nothing else ticked the bar says
 * so instead of offering actions.
 */
export function SelectionBar({
  selection,
  total,
  busy,
  onClear,
  onAction,
  onCreateTasks,
}: {
  readonly selection: NoteSelection;
  /** How many listed notes can be ticked. */
  readonly total: number;
  readonly busy?: CheckoutBusy;
  readonly onClear: () => void;
  readonly onAction: (kind: NotesDialogKind) => void;
  /** New Tasks for the ticked notes; absent where the workflow cannot go to a step that drafts them. */
  readonly onCreateTasks?: () => void;
}) {
  const { t } = useTranslation();
  const ticked = selection.notes.length + selection.leftOut;
  const full = ticked >= Math.min(total, AGENT_NOTE_BATCH_MAX);
  const held = busy !== undefined;

  return (
    <div
      role="group"
      aria-label={t('agentNotes.batch.selected')}
      className="grid shrink-0 gap-2 border-t border-divider px-4 py-3"
    >
      <div className="flex items-center justify-between gap-2">
        <Typography as="p" variant="label-md">
          {t('agentNotes.batch.count', { ticked, total })}
        </Typography>
        <IconButton
          icon="close"
          size="sm"
          variant="ghost"
          aria-label={t('agentNotes.batch.clearAll')}
          onClick={onClear}
        />
      </div>
      {busy ? <CheckoutBusyNote busy={busy} /> : null}
      {total > AGENT_NOTE_BATCH_MAX && full ? (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {t('agentNotes.batch.limit', { max: AGENT_NOTE_BATCH_MAX })}
        </Typography>
      ) : null}
      {selection.planned > 0 ? (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {t('agentNotes.batch.planned', { count: selection.planned })}
        </Typography>
      ) : null}
      {selection.notes.length === 0 ? (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {t('agentNotes.batch.onlyDecisions', { count: selection.leftOut })}
        </Typography>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant={held ? 'secondary' : 'primary'}
            disabled={held}
            onClick={onCreateTasks ?? (() => onAction('plan'))}
          >
            {t(onCreateTasks ? 'agentNotes.batch.createTasks.submit' : 'agentNotes.actions.plan', {
              count: selection.notes.length,
            })}
          </Button>
          <Menu modal={false}>
            <MenuTrigger asChild>
              <Button size="sm" variant="secondary" trailingIcon="chevron-down" disabled={held}>
                {t('agentNotes.batch.more')}
              </Button>
            </MenuTrigger>
            <MenuContent align="end">
              {(
                [
                  ...(onCreateTasks ? (['plan'] as const) : []),
                  'postpone',
                  'resolve',
                  'reject',
                ] as const
              ).map((kind) => (
                <MenuItem key={kind} onSelect={() => onAction(kind)}>
                  {t(`agentNotes.actions.${kind}`)}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        </div>
      )}
    </div>
  );
}
