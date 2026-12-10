import { useTranslation } from 'react-i18next';
import {
  isSessionNoteSource,
  type AgentNote,
  type AgentNoteEntry,
  type AgentNoteEventAuthor,
  type AgentNoteRef,
  type AgentNoteResolution,
} from '@nevo/specflow-contracts/documents';
import { formatRelativeTime, useNow } from '../../../shared/operations/panel/relativeTime';
import { personLabel } from '../../tasks/execution/presentation';
import { useViewer } from '../../tasks/execution/useViewer';
import { isConflict } from './noteEntries';

/** `src/a.ts:12-18`: where a note points, as the agent named it. */
export function refText(ref: AgentNoteRef): string {
  if (ref.line === undefined) {
    return ref.path;
  }

  return ref.endLine === undefined
    ? `${ref.path}:${ref.line}`
    : `${ref.path}:${ref.line}-${ref.endLine}`;
}

export interface NoteNames {
  /** The Specification's Task titles by id (a Task not among them shows its id). */
  readonly taskTitles: ReadonlyMap<string, string>;
  readonly sessionTitles: ReadonlyMap<string, string>;
}

/** The words the Notes page, its details and the Overview preview say about a note. */
export function useNoteText({ taskTitles, sessionTitles }: NoteNames) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const viewer = useViewer();
  /** A Task's current title; else the title a change stored (a removed Task); else its id. */
  const taskName = (taskId: string, stored?: string) => taskTitles.get(taskId) ?? stored ?? taskId;
  const dateTime = new Intl.DateTimeFormat(i18n.language, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

  const kind = (note: AgentNote) =>
    note.kind === 'issue' ? t('agentNotes.kind.issue') : t('agentNotes.kind.idea');

  /** The row's and the details' status: open again and conflict are open with a reason. */
  const status = (entry: AgentNoteEntry) => {
    if (isConflict(entry)) {
      return t('agentNotes.status.conflict');
    }

    if (entry.state.reopened) {
      return t('agentNotes.status.openAgain');
    }

    return t(`agentNotes.status.${entry.state.status}`);
  };

  const target = (taskId: string | null | undefined) =>
    taskId ? taskName(taskId) : t('agentNotes.page.specification');

  const source = (note: AgentNote) => {
    const { source: from } = note;
    if (isSessionNoteSource(from)) {
      const session = sessionTitles.get(from.sessionId);

      return session
        ? t('agentNotes.page.sourceSession', { session })
        : t('agentNotes.page.sourceSessionUntitled');
    }

    const step = from.stepTitle ?? from.step;

    return from.taskId
      ? t('agentNotes.page.sourceAttemptTask', {
          task: taskName(from.taskId),
          step,
          attempt: from.attempt,
        })
      : t('agentNotes.page.sourceAttempt', { step, attempt: from.attempt });
  };

  const author = (by: AgentNoteEventAuthor) => {
    switch (by.kind) {
      case 'attempt':
        return t('agentNotes.page.byAttempt', {
          step: by.stepTitle ?? by.step,
          attempt: by.attempt,
        });
      case 'session':
        return t('agentNotes.page.bySession');
      case 'owner':
        // A person as the sibling histories name them: "you" for the viewer, else their id.
        return personLabel(t, by.actorId, viewer);
    }
  };

  const resolution = (kindOf: AgentNoteResolution) => t(`agentNotes.resolution.${kindOf}`);

  return {
    kind,
    status,
    target,
    taskName,
    source,
    author,
    resolution,
    time: (iso: string) => dateTime.format(new Date(iso)),
    /**
     * The row's date: how long ago the note last changed, as the Sessions rows say it. None for a
     * note open again: its reopen is derived (no stored change, no date), and `changedAt` is the
     * earlier resolution's, which next to "Open again" would read as the reopen's.
     */
    changed: (entry: AgentNoteEntry) =>
      entry.state.reopened
        ? undefined
        : formatRelativeTime(entry.state.changedAt, now, i18n.language),
  };
}

export type NoteText = ReturnType<typeof useNoteText>;
