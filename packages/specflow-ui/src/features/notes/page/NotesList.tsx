import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Checkbox, EmptyState, InformationList, Typography } from '@nevo/ui';
import {
  TreeSearchEmpty,
  treePaneBlockClassName,
  treePaneTextClassName,
} from '../../../shared/document-tree';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { OperationalGroupHeader } from '../../../shared/operational-list';
import { isSelectable } from '../batch/noteSelection';
import type { InterruptedResolution } from '../read-model';
import { NoteRow } from './NoteRow';
import type { NoteGroup, NoteGroupId, NotesView } from './noteEntries';
import type { NoteText } from './useNoteText';

/** The ticked notes, where the owner may change several at once. */
export interface ListSelection {
  readonly ticked: ReadonlySet<string>;
  readonly toggle: (noteId: string) => void;
  /** Ticks every note of a group, or none of it when all of them are ticked. */
  readonly toggleGroup: (group: readonly AgentNoteEntry[]) => void;
  /** No further note can be ticked. */
  readonly atLimit: boolean;
}

/** The Notes list: its groups with their notes, each group collapsible as in every grouped list. */
export function NotesList({
  groups,
  text,
  specId,
  specEnded,
  held,
  shownId,
  interrupted,
  selection,
  refusals,
  onOpen,
}: {
  readonly groups: readonly NoteGroup[];
  readonly text: NoteText;
  readonly specId: string;
  readonly specEnded: boolean;
  /** An agent works in the checkout of the Specification. */
  readonly held: boolean;
  /** The note open beside the list. */
  readonly shownId?: string;
  readonly interrupted: ReadonlyMap<string, InterruptedResolution>;
  readonly selection?: ListSelection;
  /** The notes the last change of several left out, with the refusal's code. */
  readonly refusals: ReadonlyMap<string, string>;
  readonly onOpen: (noteId: string) => void;
}) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState<ReadonlySet<NoteGroupId>>(new Set());
  const toggle = (id: NoteGroupId) =>
    setCollapsed((current) => {
      const changed = new Set(current);
      if (!changed.delete(id)) {
        changed.add(id);
      }

      return changed;
    });

  return (
    <div className={`${treePaneBlockClassName} grid gap-2 pt-1`}>
      {groups.map(({ id, entries }) => {
        const label = t(`agentNotes.group.${id}`);
        const selectable = selection ? entries.filter(isSelectable) : [];
        const ticks = selectable.filter((entry) => selection?.ticked.has(entry.note.id)).length;

        return (
          <section key={id} className="grid min-w-0 gap-1" data-note-group={id}>
            <OperationalGroupHeader
              label={label}
              count={entries.length}
              expanded={!collapsed.has(id)}
              onToggle={() => toggle(id)}
              {...(selection
                ? {
                    leading:
                      selectable.length > 0 ? (
                        <Checkbox
                          aria-label={t('agentNotes.batch.selectGroup', { group: label })}
                          checked={ticks === selectable.length}
                          indeterminate={ticks > 0 && ticks < selectable.length}
                          disabled={selection.atLimit && ticks === 0}
                          onCheckedChange={() => selection.toggleGroup(entries)}
                        />
                      ) : null,
                  }
                : {})}
            />
            {collapsed.has(id) ? null : (
              <InformationList aria-label={label} selectable={selectable.length > 0}>
                {entries.map((entry) => {
                  const { id: noteId, title } = entry.note;
                  const refusal = refusals.get(noteId);
                  const mark = interrupted.get(noteId);

                  return (
                    <NoteRow
                      key={noteId}
                      entry={entry}
                      text={text}
                      specId={specId}
                      selected={noteId === shownId}
                      specEnded={specEnded}
                      held={held}
                      {...(mark ? { interrupted: mark } : {})}
                      {...(refusal
                        ? {
                            refusal: t(
                              refusal === 'WORKFLOW_NOTE_CHANGED'
                                ? 'agentNotes.batch.refused.changed'
                                : 'agentNotes.batch.refused.notAllowed',
                            ),
                          }
                        : {})}
                      {...(selection && selectable.length > 0
                        ? {
                            checkbox: (
                              <Checkbox
                                aria-label={t('agentNotes.batch.selectNote', { title })}
                                checked={selection.ticked.has(noteId)}
                                disabled={
                                  !isSelectable(entry) ||
                                  (selection.atLimit && !selection.ticked.has(noteId))
                                }
                                onCheckedChange={() => selection.toggle(noteId)}
                              />
                            ),
                          }
                        : {})}
                      onOpen={onOpen}
                    />
                  );
                })}
              </InformationList>
            )}
          </section>
        );
      })}
    </div>
  );
}

/** Nothing to list in this view, or for this search: what it means and the way to the other notes. */
export function NotesListEmpty({
  view,
  counts,
  searching,
  someUnreadable,
  onViewChange,
  onClearSearch,
}: {
  readonly view: NotesView;
  readonly counts: Readonly<Record<NotesView, number>>;
  readonly searching: boolean;
  /** The alert above names notes that cannot be read: nothing here says all is well. */
  readonly someUnreadable: boolean;
  readonly onViewChange: (view: NotesView) => void;
  readonly onClearSearch: () => void;
}) {
  const { t } = useTranslation();
  if (searching) {
    return (
      <TreeSearchEmpty
        title={t('agentNotes.page.noResults')}
        description={t('agentNotes.page.noResultsHelp')}
        clearLabel={t('common.clearSearch')}
        onClear={onClearSearch}
      />
    );
  }

  const planned = view === 'attention' && counts.planned > 0;
  const others = (
    <Button
      variant="secondary"
      {...(someUnreadable ? { size: 'sm' as const } : {})}
      onClick={() => onViewChange(planned ? 'planned' : 'all')}
    >
      {planned
        ? t('agentNotes.page.showPlanned')
        : t('agentNotes.page.showAll', { count: counts.all })}
    </Button>
  );
  if (someUnreadable) {
    return (
      <div className={`${treePaneTextClassName} grid justify-items-start gap-2 py-2`}>
        <Typography variant="body-md" className="text-content-primary">
          {t(
            view === 'attention'
              ? 'agentNotes.page.nothingElseNeeded'
              : 'agentNotes.page.nothingPlanned',
          )}
        </Typography>
        {others}
      </div>
    );
  }

  return (
    // The free height below the filter.
    <div className="flex h-[calc(100dvh-12rem)] flex-col">
      <EmptyState
        variant="pane"
        icon="circle-check"
        title={t(
          view === 'attention' ? 'agentNotes.page.nothingNeeded' : 'agentNotes.page.nothingPlanned',
        )}
        description={
          planned
            ? t('agentNotes.page.nothingNeededPlanned', { count: counts.planned })
            : t(
                view === 'attention'
                  ? 'agentNotes.page.nothingNeededHelp'
                  : 'agentNotes.page.nothingPlannedHelp',
              )
        }
        actions={others}
      />
    </div>
  );
}
