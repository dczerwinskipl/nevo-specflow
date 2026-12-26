import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Icon, Menu, MenuContent, MenuItem, MenuTrigger } from '@nevo/ui';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import type { DecisionActionKind, NoteActionKind } from './noteActionKinds';
import { inTasks, noteNext } from './noteEntries';

/**
 * What the owner can do with a note that waits for no decision and carries out none. One main action
 * by what happens next: Create Task for a note to review (Give to Task where the
 * workflow has no way to new Tasks now), Bring back for a postponed one or one
 * outside the Specification, Change plan for a planned one (secondary: nothing has to be done). The
 * rest is in the menu. A closed note is reopened, or its target changed. A decision request planned
 * in a Task keeps the actions of a decision request: it is never planned or postponed directly.
 */
export function NoteActions({
  entry,
  disabled,
  onAction,
  onCreateTasks,
  onDecisionAction,
}: {
  readonly entry: AgentNoteEntry;
  /** An agent Turn holds the checkout: every write is refused meanwhile. */
  readonly disabled: boolean;
  readonly onAction: (kind: NoteActionKind) => void;
  readonly onCreateTasks?: () => void;
  readonly onDecisionAction?: (kind: DecisionActionKind) => void;
}) {
  const { t } = useTranslation();
  const next = noteNext(entry, { specEnded: false, held: disabled });
  const decision = entry.state.decision !== undefined;
  const button = (kind: NoteActionKind, variant: 'primary' | 'secondary' | 'ghost') => (
    <Button
      size="sm"
      variant={disabled && variant === 'primary' ? 'secondary' : variant}
      disabled={disabled}
      onClick={() => onAction(kind)}
    >
      {t(`agentNotes.actions.${kind}`)}
    </Button>
  );
  const item = (kind: NoteActionKind) => (
    <MenuItem onSelect={() => onAction(kind)}>{t(`agentNotes.actions.${kind}`)}</MenuItem>
  );
  const group = (children: ReactNode) => (
    <div
      className="flex flex-wrap items-center gap-2"
      role="group"
      aria-label={t('agentNotes.actions.label')}
    >
      {children}
    </div>
  );
  if (next === 'done' || next === 'rejected') {
    return group(
      <>
        {button('reopen', 'secondary')}
        {decision ? null : button('retarget', 'ghost')}
      </>,
    );
  }

  if (next === 'outside') {
    return group(button('bring-back', 'primary'));
  }

  const planned = inTasks(next);

  return group(
    <>
      {next === 'postponed' ? (
        button('bring-back', 'primary')
      ) : decision ? (
        button('bring-back', 'secondary')
      ) : planned ? (
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onAction('plan')}>
          {t('agentNotes.actions.changePlan')}
        </Button>
      ) : onCreateTasks ? (
        <Button
          size="sm"
          variant={disabled ? 'secondary' : 'primary'}
          disabled={disabled}
          onClick={onCreateTasks}
        >
          {t('agentNotes.batch.createTasks.submit', { count: 1 })}
        </Button>
      ) : (
        button('plan', 'primary')
      )}
      <Menu modal={false}>
        <MenuTrigger asChild>
          <Button
            size="sm"
            variant="secondary"
            disabled={disabled}
            aria-label={t('agentNotes.decision.moreActions')}
          >
            <Icon name="ellipsis" size="sm" />
          </Button>
        </MenuTrigger>
        <MenuContent align="start">
          {onCreateTasks && !decision && (next === 'postponed' || planned) ? (
            <MenuItem onSelect={onCreateTasks}>
              {t('agentNotes.batch.createTasks.submit', { count: 1 })}
            </MenuItem>
          ) : null}
          {next === 'postponed' || (onCreateTasks && !planned && !decision) ? item('plan') : null}
          {planned && !decision ? item('bring-back') : null}
          {decision ? null : item('postpone')}
          {onDecisionAction ? (
            <>
              {decision ? null : (
                <MenuItem onSelect={() => onDecisionAction('escalate')}>
                  {t('agentNotes.decision.askDecision')}
                </MenuItem>
              )}
              <MenuItem onSelect={() => onDecisionAction('decide')}>
                {t('agentNotes.decision.decide')}
              </MenuItem>
            </>
          ) : null}
          {item('resolve')}
          {item('reject')}
        </MenuContent>
      </Menu>
    </>,
  );
}
