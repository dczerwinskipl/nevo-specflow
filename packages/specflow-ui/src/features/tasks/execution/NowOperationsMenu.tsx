import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import {
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuNote,
  MenuSeparator,
  MenuTrigger,
} from '@nevo/ui';

export interface NowOperation {
  readonly id: string;
  readonly label: string;
  readonly onSelect: () => void;
  /** Shown unavailable; the menu's note says why (Finish step while an exit gate is unmet). */
  readonly disabled?: boolean;
}

/**
 * The Now block's ⋯ menu: the workflow operations that are not its main action (an unavailable
 * Finish step, Hand to agent beside another secondary) and one note with why an operation is
 * unavailable. Return, the step id and the revision are in the Workflow inspector; the Workflow
 * history is the page header's (spec §5.3).
 */
export function NowOperationsMenu({
  operations,
  note,
}: {
  readonly operations: readonly NowOperation[];
  /** The menu's one note: lines of reason. */
  readonly note: readonly string[];
}) {
  const { t } = useTranslation();
  const noteId = useId();
  if (operations.length === 0 && note.length === 0) {
    return null;
  }

  return (
    <Menu modal={false}>
      <MenuTrigger asChild>
        <IconButton
          icon="ellipsis"
          size="sm"
          variant="ghost"
          aria-label={t('workflowExecution.now.operations')}
        />
      </MenuTrigger>
      <MenuContent align="end" aria-describedby={note.length > 0 ? noteId : undefined}>
        {operations.map((operation) => (
          <MenuItem key={operation.id} disabled={operation.disabled} onSelect={operation.onSelect}>
            {operation.label}
          </MenuItem>
        ))}
        {note.length > 0 ? (
          <>
            <MenuSeparator />
            <MenuNote id={noteId}>
              {note.map((line) => (
                <span key={line} className="block">
                  {line}
                </span>
              ))}
            </MenuNote>
          </>
        ) : null}
      </MenuContent>
    </Menu>
  );
}
