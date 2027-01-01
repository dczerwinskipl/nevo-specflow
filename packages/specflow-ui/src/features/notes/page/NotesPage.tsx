import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  AppContent,
  AppWorkspace,
  AppWorkspaceBody,
  AppWorkspaceProvider,
  Button,
  EmptyState,
  TooltipProvider,
  Typography,
  WorkspaceHeader,
  useWorkspaceCapabilities,
} from '@nevo/ui';
import type { AgentNoteEntry, CommitInfo } from '@nevo/specflow-contracts/documents';
import type { AgentNoteListResponse } from '@nevo/specflow-contracts/notes';
import type { DecisionFacts } from '@nevo/specflow-contracts/workflow';
import {
  ApplicationLocationIdentity,
  applicationLocationHeader,
} from '../../../app/navigation/ApplicationLocation';
import type { NoteAction } from '../../../app/navigation/noteAction';
import { useWorkspaceLabels } from '../../../app/navigation/useWorkspaceLabels';
import { LoadingPresentation } from '../../../app/loading/LoadingPresentation';
import { TreePane } from '../../../shared/document-tree/TreePaneLayout';
import {
  treePaneBlockClassName,
  treePaneTextClassName,
} from '../../../shared/document-tree/treePane';
import { productIcons } from '../../../shared/product-icons';
import { unreadableCopy, type UnreadableCause } from '../../../shared/unreadable/unreadable';
import type { PostAction } from '../../tasks/execution/commitResult';
import { CommitResultNote } from '../../tasks/execution/CommitResultNote';
import { StartFailure } from '../../tasks/execution/decisions/StartFailure';
import { useCarryOutDecision } from '../../tasks/execution/decisions/useCarryOutDecision';
import { ChangeFailure, NoteActionDialog, type NoteDialogTask } from '../actions/NoteActionDialog';
import { NewNoteDialog } from '../actions/NewNoteDialog';
import { useNoteAdd, type NoteAddInput } from '../actions/useNoteAdd';
import { useNoteChange, type NoteChangeInput } from '../actions/useNoteChange';
import { DecideDialog, EscalateDialog } from '../decisions/DecisionDialogs';
import type { CheckoutBusy, ReturnBlock } from '../decisions/decisionRequests';
import { CreateTasksDialog } from '../batch/CreateTasksDialog';
import { NotesDialog } from '../batch/NotesDialog';
import { SelectionPanel } from '../batch/SelectionPanel';
import { useNoteSelection } from '../batch/useNoteSelection';
import type { NotesBatchChange } from '../batch/useNotesBatch';
import type { TasksStep } from '../../tasks/execution/decisions/useCreateTasks';
import type { DecisionActionKind, NoteActionKind } from './noteActionKinds';
import { NoteDetails } from './NoteDetails';
import { NotesFilter } from './NotesFilter';
import { NotesList, NotesListEmpty } from './NotesList';
import { startsAskingAgent, useInterruptedResolutions } from '../read-model';
import { UnreadableNotes } from './UnreadableNotes';
import { groupNotes, viewCounts, type NotesView } from './noteEntries';
import { useNoteText, type NoteNames } from './useNoteText';

/**
 * The list pane's cap, the Documents tree's. The owner asked for 40–60 px more, but below about
 * 1710 px the pane is the shared split's 25 % share, which the cap does not reach (no other share
 * exists in the shared workspace), so the Notes list keeps its sibling's geometry.
 */
const LIST_MAX_PX = 360;

export interface NotesPageProps {
  readonly specId: string;
  /** Every note of the Specification (the list read); the page groups and searches them. */
  readonly entries: readonly AgentNoteEntry[];
  /** The note files that do not read back; shown above the list in every view. */
  readonly unreadable?: NonNullable<AgentNoteListResponse['unreadable']>;
  readonly names: NoteNames;
  readonly view: NotesView;
  /** The note in the address (`notes/$noteId`). */
  readonly noteId?: string;
  readonly onViewChange: (view: NotesView) => void;
  readonly onOpenNote: (noteId: string) => void;
  /** After a change: the address names the changed note, so it stays shown whatever the view. */
  readonly onKeepNote: (noteId: string) => void;
  /** Back from a note's stacked screen to the list (its view kept). */
  readonly onBackToList: () => void;
  /** The Specification's Tasks the action dialogs may name. */
  readonly tasks: readonly NoteDialogTask[];
  /** Open notes hold the Specification's completion now (its `notes-open` attention item). */
  readonly holdsCompletion?: boolean;
  /** The Specification has ended: notes are read-only, the details say why. */
  readonly specEnded: boolean;
  /** The first read has not answered yet. */
  readonly loading: boolean;
  /** The notes could not be read: the list says so with Retry (as the Sessions list does). */
  readonly loadFailed: boolean;
  /** Why, when only a person can help: from the read of the Specification. */
  readonly loadFailedCause?: UnreadableCause;
  readonly onRetry: () => void;
  /**
   * The Specification's decision facts (#328 S2: the checkpoints a return may name), from its
   * projection; absent once its run ended.
   */
  readonly decisions?: DecisionFacts;
  /** An agent Turn holds the Specification's checkout: owner note writes are refused meanwhile. */
  readonly busy?: CheckoutBusy;
  /** Why a decision cannot return now (a result waits for confirmation, an agent's attempt is open). */
  readonly returnBlock?: ReturnBlock;
  /** The step new Tasks are drafted in, when the run may go back to it now. */
  readonly tasksStep?: TasksStep;
  /** The dialog the page opens with, on the note in the address (a decision's action in Now). */
  readonly opening?: NoteAction;
}

/**
 * The Specification's Notes (#350 S2): the Documents page's two panes. The list (search, one
 * filter button, groups, direct changes of several notes) in Primary, capped like the Documents tree; the selected note in Secondary. Stacked layouts
 * show the list, and a note as its own stacked screen with the header's Back.
 */
export function NotesPage(props: NotesPageProps) {
  return (
    <AppWorkspaceProvider scopeKey={props.specId}>
      <TooltipProvider delayDuration={300}>
        <NotesWorkspace {...props} />
      </TooltipProvider>
    </AppWorkspaceProvider>
  );
}

function NotesWorkspace({
  specId,
  entries,
  unreadable = [],
  names,
  view,
  noteId,
  onViewChange,
  onOpenNote,
  onKeepNote,
  onBackToList,
  tasks,
  holdsCompletion = false,
  specEnded,
  loading,
  loadFailed,
  loadFailedCause,
  onRetry,
  decisions,
  busy,
  returnBlock,
  tasksStep,
  opening,
}: NotesPageProps) {
  const { t } = useTranslation();
  const title = t('specification.viewNotes');
  const workspaceLabels = useWorkspaceLabels(title);
  const { supportsSplit, measured } = useWorkspaceCapabilities();
  const text = useNoteText(names);
  const [term, setTerm] = useState('');
  const situation = { specEnded, held: busy !== undefined };
  const counts = viewCounts(entries, situation);
  const groups = groupNotes(entries, view, { term, ...situation });
  const listed = groups.flatMap((group) => group.entries);
  // Split layouts always show a note: the one in the address (whatever the view, so a note just
  // planned stays shown), else the list's first (as Documents opens its start document). Stacked
  // layouts show one only when the address names it.
  const shown = loadFailed
    ? undefined
    : (entries.find((entry) => entry.note.id === noteId) ??
      (supportsSplit ? listed[0] : undefined));
  // Decided by an attempt the owner interrupted (ADR 0036): rows and details say what backs it.
  const interrupted = useInterruptedResolutions(specId, entries);
  const [request, setRequest] = useState<
    | {
        kind: Exclude<NoteActionKind, 'plan' | 'postpone' | 'bring-back'> | 'decide' | 'escalate';
        noteId: string;
      }
    | undefined
  >(opening && noteId ? { kind: opening, noteId } : undefined);
  // Give to Task or Postpone, for the note of the details.
  const [planning, setPlanning] = useState<{
    kind: 'plan' | 'postpone';
    entry: AgentNoteEntry;
  }>();
  // Several listed notes ticked and changed at once.
  const several = useNoteSelection(specId, listed);
  // Create Tasks: the notes and the step as they were when the owner opened it.
  const [creating, setCreating] = useState<{
    notes: readonly AgentNoteEntry[];
    leftOut: number;
    step: TasksStep;
  }>();
  const createTasks = tasksStep
    ? (notes: readonly AgentNoteEntry[], leftOut = 0) =>
        setCreating({ notes, leftOut, step: tasksStep })
    : undefined;
  const [adding, setAdding] = useState(false);
  // Stacked: the list's scroll while a note is open over it, so Back returns to where it was
  // (with the same view). Kept by this page for its lifetime; not UI state.
  const [listScroll] = useState(() => ({
    view: undefined as NotesView | undefined,
    top: 0,
  }));
  const listViewport = useRef<HTMLDivElement | null>(null);
  const viewportRef = useCallback(
    (element: HTMLDivElement | null) => {
      listViewport.current = element;
      if (element && listScroll.view === view) {
        element.scrollTop = listScroll.top;
        listScroll.view = undefined;
      }
    },
    [listScroll, view],
  );
  const openNote = (id: string) => {
    if (!supportsSplit && listViewport.current) {
      listScroll.view = view;
      listScroll.top = listViewport.current.scrollTop;
    }

    onOpenNote(id);
  };

  const change = useNoteChange(specId);
  const add = useNoteAdd(specId);
  const carryOut = useCarryOutDecision(specId, (id) => {
    const decision = entries.find((entry) => entry.note.id === id)?.state.decision;

    return decision?.current && { decisionId: decision.current.eventId, carrier: decision.carrier };
  });
  // What the latest change's commits left to say (its document operation's commit failed; the
  // owner's commit after it failed or held files back), shown by that note's actions as the sibling
  // owner writes show theirs, until the next action is opened.
  const [committed, setCommitted] = useState<{
    noteId: string;
    action: NoteChangeInput['action'] | 'add';
    postActions: readonly PostAction[];
    /** The change's document operation (its id is the note event's) and its commit. */
    operationCommit?: { operationId: string; commit: CommitInfo };
  }>();
  /**
   * Back to Needs attention: at once from a plan or a postponement, which keep no outcome; with a
   * reason from a closed outcome (outside this Specification, or resolved by creating a Task).
   */
  const bringBack = (entry: AgentNoteEntry) => {
    if (entry.state.status === 'outside' || entry.state.plan?.by === 'resolution') {
      setRequest({ kind: 'reopen', noteId: entry.note.id });

      return;
    }

    submit({ noteId: entry.note.id, action: 'retarget', fields: { targetTaskId: null } });
  };

  const openAction = (kind: NoteActionKind | 'decide' | 'escalate') => {
    if (!shown) {
      return;
    }

    change.reset();
    setCommitted(undefined);
    if (kind === 'plan' || kind === 'postpone') {
      setPlanning({ kind, entry: shown });
    } else if (kind === 'bring-back') {
      bringBack(shown);
    } else {
      setRequest({ kind, noteId: shown.note.id });
    }
  };

  const openDecisionAction = (kind: DecisionActionKind) => {
    if (!shown) {
      return;
    }

    if (kind === 'run') {
      const decision = shown.state.decision;
      if (decision?.current) {
        setCommitted(undefined);
        carryOut.run({
          noteId: shown.note.id,
          title: shown.note.title,
          decisionId: decision.current.eventId,
          agentKnown: startsAskingAgent(shown),
        });
      }

      return;
    }

    openAction(kind);
  };

  const openNewNote = () => {
    add.reset();
    setCommitted(undefined);
    setAdding(true);
  };

  const submitNew = (input: NoteAddInput) =>
    add.mutate(input, {
      onSuccess: (result) => {
        setAdding(false);
        setCommitted({
          noteId: result.noteId,
          action: 'add',
          postActions: result.postActions ?? [],
          ...(result.commit
            ? { operationCommit: { operationId: result.noteId, commit: result.commit } }
            : {}),
        });
        onKeepNote(result.noteId);
      },
    });

  // The dialog cannot be dismissed while its change is pending (as the Sessions dialogs), so the
  // success always belongs to the dialog the owner is looking at.
  const submit = (input: NoteChangeInput) =>
    change.mutate(input, {
      onSuccess: (result) => {
        setRequest(undefined);
        setPlanning(undefined);
        setCommitted({
          noteId: input.noteId,
          action: input.action,
          postActions: result.postActions ?? [],
          ...(result.commit
            ? { operationCommit: { operationId: result.eventId, commit: result.commit } }
            : {}),
        });
        onKeepNote(input.noteId);
      },
    });

  const changeView = (next: NotesView) => {
    if (next !== view) {
      several.clear();
    }

    onViewChange(next);
  };

  const submitPlan = (input: NotesBatchChange) => {
    if (planning && (input.kind === 'plan' || input.kind === 'postpone')) {
      const { kind: action, ...fields } = input;
      submit({ noteId: planning.entry.note.id, action, fields } as NoteChangeInput);
    }
  };

  const startFailure = shown && carryOut.failureOf(shown.note.id);
  const requested = entries.find((entry) => entry.note.id === request?.noteId);
  const closeRequest = (open: boolean) => {
    if (!open) {
      change.reset();
      setRequest(undefined);
      setPlanning(undefined);
    }
  };

  const dialog = (
    <>
      <NoteActionDialog
        action={
          request && request.kind !== 'decide' && request.kind !== 'escalate' ? request.kind : null
        }
        entry={entries.find((entry) => entry.note.id === request?.noteId)}
        tasks={tasks}
        specEnded={specEnded}
        pending={change.isPending}
        error={change.error}
        onSubmit={submit}
        onOpenChange={closeRequest}
      />
      <NotesDialog
        kind={planning?.kind ?? null}
        notes={planning ? [planning.entry] : []}
        tasks={tasks}
        holdsCompletion={holdsCompletion}
        pending={change.isPending}
        error={change.error}
        {...(createTasks && planning
          ? {
              onCreateTasks: () => {
                createTasks([planning.entry]);
                closeRequest(false);
              },
            }
          : {})}
        onSubmit={submitPlan}
        onOpenChange={closeRequest}
      />
      <CreateTasksDialog
        specId={specId}
        notes={creating?.notes ?? []}
        leftOut={creating?.leftOut ?? 0}
        step={creating?.step}
        onClose={() => setCreating(undefined)}
      />
      <DecideDialog
        entry={request?.kind === 'decide' ? requested : undefined}
        facts={decisions}
        {...(returnBlock ? { returnBlock } : {})}
        pending={change.isPending}
        error={change.error}
        onSubmit={submit}
        onOpenChange={closeRequest}
      />
      <EscalateDialog
        entry={request?.kind === 'escalate' ? requested : undefined}
        pending={change.isPending}
        error={change.error}
        onSubmit={submit}
        onOpenChange={closeRequest}
      />
      <NewNoteDialog
        open={adding}
        tasks={tasks}
        {...(busy ? { busy } : {})}
        pending={add.isPending}
        error={add.error}
        onSubmit={submitNew}
        onOpenChange={setAdding}
      />
      {carryOut.dialog}
    </>
  );
  const details = (titleAs: 'h1' | 'h3') =>
    shown ? (
      <AppContent className="h-full w-full">
        <AppWorkspaceBody scroll="area" padding="page">
          <NoteDetails
            entry={shown}
            text={text}
            specId={specId}
            titleAs={titleAs}
            specEnded={specEnded}
            interrupted={shown ? interrupted.get(shown.note.id) : undefined}
            onAction={openAction}
            {...(createTasks ? { onCreateTasks: () => createTasks([shown]) } : {})}
            {...(busy ? { busy } : {})}
            starting={carryOut.startingNoteId === shown.note.id}
            onDecisionAction={openDecisionAction}
            commitNote={
              // Brought back at once, without a dialog: a failure is said by the actions.
              change.error &&
              !request &&
              !planning &&
              change.variables?.noteId === shown.note.id ? (
                <ChangeFailure error={change.error} />
              ) : startFailure ? (
                <StartFailure error={startFailure} specId={specId} />
              ) : committed?.noteId === shown.note.id ? (
                <CommitResultNote
                  postActions={committed.postActions}
                  done={t(`agentNotes.done.${committed.action}`)}
                  operationCommit={committed.operationCommit}
                />
              ) : null
            }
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

  const ready = !loading && !loadFailed;
  const failedCopy = loadFailedCause && unreadableCopy(loadFailedCause);

  return (
    <>
      <AppWorkspace
        scroll="content"
        fit="available"
        primaryMaxPx={LIST_MAX_PX}
        split="secondary"
        labels={workspaceLabels}
      >
        <AppWorkspace.Primary
          header={applicationLocationHeader({
            title,
            view: 'notes',
            specId,
            // The owner's New note (#328 S2), where Documents has New document; none once ended.
            ...(specEnded || loadFailed
              ? {}
              : {
                  actions: [
                    {
                      id: 'new-note',
                      label: t('agentNotes.decision.newNote.action'),
                      icon: 'plus' as const,
                      primary: true,
                      onPress: openNewNote,
                    },
                  ],
                }),
          })}
        >
          <AppContent className="h-full w-full">
            {/* The location header is a breadcrumb trail; the page still needs its level-1 heading. */}
            <h1 tabIndex={-1} className="sr-only" data-page-title>
              {title}
            </h1>
            <TreePane
              viewportRef={viewportRef}
              header={
                ready && entries.length > 0 ? (
                  <NotesFilter
                    view={view}
                    counts={counts}
                    term={term}
                    onViewChange={changeView}
                    onTermChange={setTerm}
                  />
                ) : undefined
              }
            >
              {ready && unreadable.length > 0 ? (
                <div className={`${treePaneBlockClassName} py-2`}>
                  <UnreadableNotes files={unreadable} specEnded={specEnded} />
                </div>
              ) : null}
              {loadFailed ? (
                <div className={`${treePaneBlockClassName} py-2`}>
                  <Alert
                    role="alert"
                    tone="attention"
                    title={t(failedCopy?.title ?? 'agentNotes.page.loadFailed')}
                  >
                    {failedCopy ? <p className="mb-3">{t(failedCopy.description)}</p> : null}
                    <Button variant="secondary" size="sm" onClick={onRetry}>
                      {t('common.retry')}
                    </Button>
                  </Alert>
                </div>
              ) : loading ? (
                <div className={`${treePaneBlockClassName} py-2`}>
                  <LoadingPresentation shape="list" label={t('agentNotes.page.loading')} />
                </div>
              ) : entries.length === 0 ? (
                unreadable.length > 0 ? null : (
                  <div className={`${treePaneTextClassName} grid gap-1 py-2`}>
                    <Typography variant="body-md" className="text-content-primary">
                      {t('agentNotes.page.emptyAll')}
                    </Typography>
                    <Typography variant="body-sm" className="text-content-secondary">
                      {t('agentNotes.page.emptyAllHelp')}
                    </Typography>
                  </div>
                )
              ) : listed.length === 0 ? (
                <NotesListEmpty
                  view={view}
                  counts={counts}
                  searching={term.trim() !== ''}
                  someUnreadable={unreadable.length > 0}
                  onViewChange={changeView}
                  onClearSearch={() => setTerm('')}
                />
              ) : (
                <NotesList
                  groups={groups}
                  text={text}
                  specId={specId}
                  specEnded={specEnded}
                  held={situation.held}
                  {...(supportsSplit && shown ? { shownId: shown.note.id } : {})}
                  interrupted={interrupted}
                  {...(specEnded ? {} : { selection: several })}
                  refusals={several.refusals}
                  onOpen={openNote}
                />
              )}
            </TreePane>
            {specEnded ? null : (
              <SelectionPanel
                state={several}
                tasks={tasks}
                holdsCompletion={holdsCompletion}
                {...(createTasks ? { onCreateTasks: createTasks } : {})}
                {...(busy ? { busy } : {})}
              />
            )}
          </AppContent>
        </AppWorkspace.Primary>
        {supportsSplit && ready && entries.length > 0 ? (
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
