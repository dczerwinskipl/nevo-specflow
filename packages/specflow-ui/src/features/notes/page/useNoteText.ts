import { useTranslation } from 'react-i18next';
import {
  isOwnerNoteSource,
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

  /**
   * What a note is about now, for its row: its Task, the Specification, or the Specification with
   * the Task it was recorded about when it fell back to it (that Task was removed, cancelled or
   * finished while the note is open).
   */
  const about = (state: AgentNoteEntry['state']) =>
    state.fallback
      ? t('agentNotes.page.fallbackTarget', {
          task: taskName(state.fallback.taskId, state.fallback.taskTitle),
        })
      : target(state.target.taskId);

  /**
   * Where the note was recorded, for the details: the Session (with its title while the
   * Specification lists it, so the details can open it) and what in it recorded the note: the step
   * and attempt (with the attempt's Task unless it is the note's own target), or an agent
   * conversation.
   */
  const sourceDetail = (
    note: AgentNote,
    targetTaskId?: string | null,
  ): { session?: { id: string; title: string }; detail: string } => {
    const { source: from } = note;
    // A note the owner created (#328 S2): the person, as the histories name them.
    if (isOwnerNoteSource(from)) {
      return { detail: person(from.actorId) };
    }

    const title = sessionTitles.get(from.sessionId);
    const session = title ? { session: { id: from.sessionId, title } } : {};
    if (isSessionNoteSource(from)) {
      return { ...session, detail: t('agentNotes.page.sourceSessionUntitled') };
    }

    const step = from.stepTitle ?? from.step;

    return {
      ...session,
      detail:
        from.taskId && from.taskId !== targetTaskId
          ? t('agentNotes.page.sourceStepAttemptTask', {
              task: taskName(from.taskId),
              step,
              attempt: from.attempt,
            })
          : t('agentNotes.page.sourceStepAttempt', { step, attempt: from.attempt }),
    };
  };

  // A person as the sibling histories name them: the viewer, else their id. The shared "you" is
  // worded to follow "by" ("przez ciebie"); a note names its author on its own ("Ty").
  const person = (actorId: string) => {
    const label = personLabel(t, actorId, viewer);

    return label === t('workflowExecution.actor.you') ? t('agentNotes.page.byYou') : label;
  };

  const author = (by: AgentNoteEventAuthor) => {
    switch (by.kind) {
      case 'attempt':
        return t('agentNotes.page.sourceStepAttempt', {
          step: by.stepTitle ?? by.step,
          attempt: by.attempt,
        });
      case 'session':
        return t('agentNotes.page.bySession');
      case 'owner':
        return person(by.actorId);
    }
  };

  const resolution = (kindOf: AgentNoteResolution) => t(`agentNotes.resolution.${kindOf}`);

  return {
    kind,
    status,
    target,
    about,
    taskName,
    sourceDetail,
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
