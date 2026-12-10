import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  AppContent,
  AppWorkspace,
  AppWorkspaceBody,
  AppWorkspaceProvider,
  Button,
  EmptyState,
  InformationList,
  SegmentedControl,
  Typography,
  WorkspaceHeader,
  useWorkspaceCapabilities,
} from '@nevo/ui';
import {
  ApplicationLocationIdentity,
  applicationLocationHeader,
} from '../../../app/navigation/ApplicationLocation';
import { useWorkspaceLabels } from '../../../app/navigation/useWorkspaceLabels';
import { TreePane } from '../../../shared/document-tree/TreePaneLayout';
import {
  treePaneBlockClassName,
  treePaneTextClassName,
} from '../../../shared/document-tree/treePane';
import { productIcons } from '../../../shared/product-icons';
import { NoteActionDialog, type NoteDialogTask } from '../actions/NoteActionDialog';
import { NoteDetails, type NoteActionRequest } from './NoteDetails';
import { NoteRow } from './NoteRow';
import { countNotes, filterNotes, type AgentNoteEntry, type AgentNoteFilter } from './noteEntries';
import { useNoteText, type NoteNames } from './useNoteText';

const filters: readonly AgentNoteFilter[] = ['open', 'done', 'rejected', 'all'];

export interface NotesPageProps {
  readonly specId: string;
  readonly entries: readonly AgentNoteEntry[];
  readonly names: NoteNames;
  readonly filter: AgentNoteFilter;
  /** The note in the address (`notes/$noteId`). */
  readonly noteId?: string;
  readonly onFilterChange: (filter: AgentNoteFilter) => void;
  readonly onOpenNote: (noteId: string) => void;
  /** Back from a note's stacked screen to the list (its filter kept). */
  readonly onBackToList: () => void;
  /** The Specification's Tasks the action dialogs may name. */
  readonly tasks: readonly NoteDialogTask[];
  /** Mock: a dialog open from the start, with its empty-submit errors when `showValidation`. */
  readonly initialAction?: NoteActionRequest;
  readonly showValidation?: boolean;
  /** The Specification has ended: notes are read-only, the details say why. */
  readonly specEnded?: boolean;
  /** The notes could not be read: the list says so with Retry (as the Sessions list does). */
  readonly loadFailed?: boolean;
  readonly onRetry: () => void;
}

/**
 * The Specification's Notes (#350 S2, MOCK): the Documents page's two panes. The list (filter, rows)
 * in Primary, at most 360 px like the Documents tree; the selected note in Secondary. Stacked
 * layouts show the list, and a note as its own stacked screen with the header's Back.
 */
export function NotesPage(props: NotesPageProps) {
  return (
    <AppWorkspaceProvider scopeKey={props.specId}>
      <NotesWorkspace {...props} />
    </AppWorkspaceProvider>
  );
}

function NotesWorkspace({
  specId,
  entries,
  names,
  filter,
  noteId,
  onFilterChange,
  onOpenNote,
  onBackToList,
  tasks,
  initialAction,
  showValidation,
  specEnded = false,
  loadFailed = false,
  onRetry,
}: NotesPageProps) {
  const { t } = useTranslation();
  const title = t('specification.viewNotes');
  const workspaceLabels = useWorkspaceLabels(title);
  const { supportsSplit, measured } = useWorkspaceCapabilities();
  const text = useNoteText(names);
  const counts = countNotes(entries);
  const listed = filterNotes(entries, filter);
  // Split layouts always show a note: the one in the address, else the list's first (as Documents
  // opens its start document). Stacked layouts show one only when the address names it.
  const shown = loadFailed
    ? undefined
    : (entries.find((entry) => entry.note.id === noteId) ??
      (supportsSplit ? listed[0] : undefined));
  const [request, setRequest] = useState<NoteActionRequest | undefined>(initialAction);
  const dialog = (
    <NoteActionDialog
      action={request?.kind ?? null}
      resolution={request?.resolution}
      entry={entries.find((entry) => entry.note.id === request?.noteId)}
      tasks={tasks}
      showValidation={showValidation && request === initialAction}
      specEnded={specEnded}
      onOpenChange={(open) => {
        if (!open) {
          setRequest(undefined);
        }
      }}
    />
  );
  const details = (titleAs: 'h1' | 'h3') =>
    shown ? (
      <AppContent className="h-full w-full">
        <AppWorkspaceBody scroll="area">
          <NoteDetails
            entry={shown}
            text={text}
            specId={specId}
            titleAs={titleAs}
            specEnded={specEnded}
            onAction={setRequest}
          />
        </AppWorkspaceBody>
      </AppContent>
    ) : null;

  if (measured && !supportsSplit && shown) {
    return (
      <>
        <AppWorkspace split="primary" labels={workspaceLabels}>
          <AppWorkspace.Primary
            back={{ label: t('navigation.backTo', { parent: title }), onBack: onBackToList }}
            header={
              <WorkspaceHeader
                title={title}
                as="span"
                identityContent={
                  <ApplicationLocationIdentity
                    title={title}
                    view="note"
                    specId={specId}
                    detailLabel={shown.note.title}
                  />
                }
              />
            }
          >
            {details('h1')}
          </AppWorkspace.Primary>
        </AppWorkspace>
        {dialog}
      </>
    );
  }

  const count = {
    open: counts.open,
    done: counts.done,
    rejected: counts.rejected,
    all: counts.total,
  };

  return (
    <>
      <AppWorkspace
        scroll="content"
        fit="available"
        primaryMaxPx={360}
        split="secondary"
        labels={workspaceLabels}
      >
        <AppWorkspace.Primary header={applicationLocationHeader({ title, view: 'notes', specId })}>
          <AppContent className="h-full w-full">
            {/* The location header is a breadcrumb trail; the page still needs its level-1 heading. */}
            <h1 tabIndex={-1} className="sr-only" data-page-title>
              {title}
            </h1>
            <TreePane
              header={
                entries.length > 0 && !loadFailed ? (
                  <div className={`${treePaneBlockClassName} pt-2 pb-1`}>
                    <SegmentedControl
                      aria-label={t('agentNotes.page.filter')}
                      value={filter}
                      onValueChange={(value) => onFilterChange(value as AgentNoteFilter)}
                      className="flex w-full"
                    >
                      {filters.map((value) => (
                        <SegmentedControl.Item key={value} value={value} className="px-1.5">
                          <span className="truncate">{t(`agentNotes.filter.${value}`)}</span>
                          <span className="ml-1 text-content-muted">{count[value]}</span>
                        </SegmentedControl.Item>
                      ))}
                    </SegmentedControl>
                  </div>
                ) : undefined
              }
            >
              {loadFailed ? (
                <div className={`${treePaneBlockClassName} py-2`}>
                  <Alert role="alert" tone="attention" title={t('agentNotes.page.loadFailed')}>
                    <Button variant="secondary" size="sm" onClick={onRetry}>
                      {t('common.retry')}
                    </Button>
                  </Alert>
                </div>
              ) : entries.length === 0 ? (
                <div className={`${treePaneTextClassName} grid gap-1 py-2`}>
                  <Typography variant="body-md" className="text-content-primary">
                    {t('agentNotes.page.emptyAll')}
                  </Typography>
                  <Typography variant="body-sm" className="text-content-secondary">
                    {t('agentNotes.page.emptyAllHelp')}
                  </Typography>
                </div>
              ) : listed.length === 0 ? (
                <div className={`${treePaneTextClassName} grid justify-items-start gap-2 py-2`}>
                  <Typography variant="body-md" className="text-content-secondary">
                    {t(`agentNotes.page.emptyFilter.${filter === 'all' ? 'open' : filter}`)}
                  </Typography>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="-ml-2"
                    onClick={() => onFilterChange('all')}
                  >
                    {t('agentNotes.page.showAll', { count: counts.total })}
                  </Button>
                </div>
              ) : (
                <div className={treePaneBlockClassName}>
                  <InformationList aria-label={t(`agentNotes.filter.${filter}`)}>
                    {listed.map((entry) => (
                      <NoteRow
                        key={entry.note.id}
                        entry={entry}
                        text={text}
                        selected={supportsSplit && entry.note.id === shown?.note.id}
                        onOpen={onOpenNote}
                      />
                    ))}
                  </InformationList>
                </div>
              )}
            </TreePane>
          </AppContent>
        </AppWorkspace.Primary>
        {supportsSplit && entries.length > 0 && !loadFailed ? (
          <AppWorkspace.Secondary
            header={
              <WorkspaceHeader
                title={t('agentNotes.page.noteTitle')}
                icon={productIcons.note.item}
                headingLevel={2}
              />
            }
          >
            {details('h3') ?? (
              <EmptyState
                variant="pane"
                icon={productIcons.note.collection}
                title={t('agentNotes.page.noNoteTitle')}
                description={t('agentNotes.page.noNoteHelp')}
              />
            )}
          </AppWorkspace.Secondary>
        ) : null}
      </AppWorkspace>
      {dialog}
    </>
  );
}
