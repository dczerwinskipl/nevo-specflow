import { Fragment, useId, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  CheckboxField,
  ChoiceList,
  Combobox,
  ComboboxItem,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogDismiss,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  IconButton,
  InlineNote,
  TextArea,
  Typography,
} from '@nevo/ui';
import { productIcons } from '../../../shared/product-icons';

const DocumentIcon = productIcons.document.item;
import {
  FINDING_TEXT_MAX_LENGTH,
  TASK_STATUS_REASON_MAX_LENGTH,
} from '@nevo/specflow-contracts/documents';
import type {
  Finding,
  GateStatus,
  WorkflowActionProjection,
  WorkflowHistory,
} from '@nevo/specflow-contracts/workflow';
import { answerSummaryOf } from './findings/answersModel';
import { FinishAnswers } from './findings/FinishAnswers';
import { FinishFindings } from './findings/FinishFindings';
import { findingAnswersOf, type FindingOutcomeDraft } from './findings/findingsModel';
import {
  closableInFinishDialog,
  FinishTasksOpenNote,
  FinishTasksUndecidedNote,
  stillOpenAfterFinish,
} from './FinishTasksOpen';
import { GateList, type GateAction, type GateTaskLink } from './GateList';
import { transitionLabel } from './presentation';
import { workflowRefusalOf } from './refusal';
import type { FinishArtifactCreation } from './useFinishArtifactCreation';
import { WorkflowRefusalAlert } from './WorkflowRefusalAlert';
import { TextAction } from '../../../shared/actions';

type Finish = NonNullable<WorkflowActionProjection['actions']['finish']>;
export type FinishTransition = Finish['transitions'][number];

const FEEDBACK_COUNTER_THRESHOLD = 12_000;

/** What the owner has chosen and typed; it outlives the dialog (a gate action closes it). */
export interface FinishDraft {
  /** The attempt the draft belongs to (`step#attempt`); a draft of another attempt is ignored. */
  readonly attemptKey: string;
  readonly transitionId?: string;
  readonly feedback: string;
  readonly artifacts: readonly string[];
  /** Drafts this step produced earlier that the owner unticked: the finish cancels them. */
  readonly droppedDrafts: readonly string[];
  /** What the owner said of the open findings a result waits for, by finding. */
  readonly findings: Readonly<Record<string, FindingOutcomeDraft>>;
}

export interface ArtifactOption {
  readonly value: string;
  readonly label: string;
  /** Authoring state when known: `draft` documents remain drafts after finishing. */
  readonly authoring?: 'draft' | 'ready';
}

export const attemptKeyOf = (finish: Pick<Finish, 'step' | 'attempt'>) =>
  `${finish.step}#${finish.attempt}`;

/**
 * A gate as a finish that cancels `droppedDrafts` leaves it: an unmet `drafts` gate without those
 * drafts (the Engine judges only the drafts the finish keeps), met once none is left. A `drafts`
 * gate is unmet only through its failing drafts; any other gate is returned as it is (a `notes`
 * gate included: the Engine judges it on the notes as the finish leaves them, and refuses the
 * finish when a cancelled draft leaves an open note about the whole Specification).
 */
export function gateAfterFinish(gate: GateStatus, droppedDrafts: readonly string[]): GateStatus {
  if (gate.type !== 'document') {
    return gate;
  }

  const failing = gate.drafts ?? [];
  if (gate.status !== 'unsatisfied' || gate.scope.kind !== 'drafts' || failing.length === 0) {
    return gate;
  }

  const kept = failing.filter((entry) => !droppedDrafts.includes(entry.taskId));
  if (kept.length === failing.length) {
    return gate;
  }

  const {
    reason: _reason,
    drafts: _drafts,
    documentId: _documentId,
    missingSections: _missing,
    ...facts
  } = gate;

  return kept.length === 0
    ? { ...facts, status: 'satisfied' }
    : { ...facts, status: 'unsatisfied', reason: kept[0]!.reason, drafts: kept };
}

/** Breaks long paths cleanly at `/` separators first, falling back to `anywhere` only for huge segments. */
function WrappablePath({ path }: { readonly path: string }) {
  const parts = path.split('/');

  return (
    <span className="break-words [overflow-wrap:anywhere] text-content-muted">
      {parts.map((part, index) => (
        <Fragment key={`${index}-${part}`}>
          {index > 0 ? (
            <>
              /<wbr />
            </>
          ) : null}
          {part}
        </Fragment>
      ))}
    </span>
  );
}

export interface FinishStepDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The Specification of the step: a refusal over its open notes leads to them. */
  readonly specId?: string;
  readonly stepTitle: string;
  readonly finish: Finish;
  readonly draft: FinishDraft;
  readonly onDraftChange: (draft: FinishDraft) => void;
  /** The open findings of the run: a result that waits for some of them asks for their outcomes. */
  readonly findings?: readonly Finding[];
  /** Reads them again when the projection names a finding without its data. */
  readonly findingsRead?: { readonly reading: boolean; readonly retry: () => void };
  /** Says who answered those findings. */
  readonly history?: WorkflowHistory | undefined;
  /** Reopened after a gate action: the gates were read again, the draft is as it was left. */
  readonly rechecked: boolean;
  readonly artifactOptions: readonly ArtifactOption[];
  /** Optional import & save-feedback-as-artifact controller wired by WorkflowNow. */
  readonly artifactCreation?: FinishArtifactCreation;
  readonly gateActionFor?: (gate: GateStatus) => GateAction | undefined;
  readonly gateDocument?: (gate: GateStatus) => string | undefined;
  /** Opens a draft Task an unmet `drafts` gate names (the draft is kept, as for a gate action). */
  readonly gateTask?: GateTaskLink;
  /** The step produces Tasks: its own earlier drafts are listed; Tasks made by hand stay. */
  readonly producesTasks: boolean;
  readonly pending: boolean;
  readonly error: unknown;
  readonly onSubmit: () => void;
  /**
   * The chosen artifacts that are uncommitted files (ADR 0029): Finish warns, never refuses, and
   * never commits them; `onCommitFirst` opens the Commit panel (the draft is kept).
   */
  readonly uncommitted?: readonly string[];
  readonly onCommitFirst?: () => void;
  /** Opens the findings, led by the first of the named ones (the draft is kept). */
  readonly onOpenFindings?: (ids: readonly string[]) => void;
}

/** The footer's own breakpoint (`sm`): below it the sheet fills the viewport and the footer is compact. */
const SIDE_BY_SIDE = '(min-width: 40rem)';
const subscribeSideBySide = (changed: () => void) => {
  const media = window.matchMedia(SIDE_BY_SIDE);
  media.addEventListener('change', changed);

  return () => media.removeEventListener('change', changed);
};

const useSideBySide = () =>
  useSyncExternalStore(subscribeSideBySide, () => window.matchMedia(SIDE_BY_SIDE).matches);

/**
 * Finish the active attempt: one result of the projection's transitions, feedback (required when
 * the result demands it), optional artifacts (selected or imported in-form), and exit gates of the
 * chosen result. Oversized feedback can be saved directly as an artifact without losing any input.
 */
export function FinishStepDialog({
  open,
  onOpenChange,
  specId,
  stepTitle,
  finish,
  draft,
  onDraftChange,
  findings = [],
  findingsRead,
  history,
  rechecked,
  artifactOptions,
  artifactCreation,
  gateActionFor,
  gateDocument,
  gateTask,
  producesTasks,
  pending,
  error,
  onSubmit,
  uncommitted = [],
  onCommitFirst,
  onOpenFindings,
}: FinishStepDialogProps) {
  const { t, i18n } = useTranslation();
  const sideBySide = useSideBySide();
  const formId = useId();
  const resultLabelId = useId();
  const feedbackRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [artifactQuery, setArtifactQuery] = useState('');
  const focusAttached = useRef<string | undefined>(undefined);
  const focusArtifactPicker = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  // A submit without every outcome: each missing one is named at its finding from then on.
  const [outcomesAsked, setOutcomesAsked] = useState(false);
  const selected = finish.transitions.find((transition) => transition.id === draft.transitionId);
  const feedbackRequired = selected?.feedback === 'required';
  const feedbackLength = draft.feedback.trim().length;
  const feedbackMissing = feedbackRequired && feedbackLength === 0;
  const feedbackTooLong = feedbackLength > TASK_STATUS_REASON_MAX_LENGTH;
  const showFeedbackCounter = feedbackLength >= FEEDBACK_COUNTER_THRESHOLD && !feedbackTooLong;
  // The gates as this finish leaves them: a `drafts` gate no longer waits for the drafts the owner
  // unticked, since the finish cancels them and the Engine does not judge them.
  const gates = (selected?.gates ?? []).map((gate) => gateAfterFinish(gate, draft.droppedDrafts));
  const gatesUnmet = gates.some((gate) => gate.status === 'unsatisfied');
  const unavailable = selected?.unavailable;
  const closedHere =
    selected !== undefined &&
    closableInFinishDialog(selected) &&
    stillOpenAfterFinish(selected, draft.droppedDrafts).length === 0 &&
    !gatesUnmet;
  const gatesMetHere = unavailable === 'gate-unsatisfied' && !gatesUnmet;
  const openFindings = selected?.openFindings ?? [];
  const given = openFindings.length === 0 ? answerSummaryOf(findings, finish) : undefined;
  const answers = findingAnswersOf(openFindings, findings, draft.findings, FINDING_TEXT_MAX_LENGTH);
  const undecided = answers.filter(({ problem }) => problem !== undefined);
  const unread = undecided.some(({ problem }) => problem === 'unread');
  const missingOutcome = undecided[0]?.id;
  const artifactBusy =
    (artifactCreation?.importing ?? false) || (artifactCreation?.savingFeedback ?? false);
  const blocked =
    !selected ||
    feedbackMissing ||
    feedbackTooLong ||
    artifactBusy ||
    (unavailable !== undefined && unavailable !== 'findings-open' && !closedHere && !gatesMetHere);
  const blockedReason = (() => {
    if (artifactBusy) {
      return t('workflowExecution.finish.blocked.artifactBusy');
    }

    if (!selected) {
      return t('workflowExecution.finish.blocked.noResult');
    }

    if (feedbackMissing) {
      return t('workflowExecution.finish.blocked.feedback');
    }

    if (feedbackTooLong) {
      return t('workflowExecution.finish.feedbackTooLong', {
        max: TASK_STATUS_REASON_MAX_LENGTH,
        current: feedbackLength,
      });
    }

    if (gatesUnmet) {
      return t('workflowExecution.finish.blocked.gates');
    }

    if (blocked) {
      return t('workflowExecution.finish.blocked.unavailable');
    }

    if (unread) {
      return t('workflowExecution.findings.finish.unread.blocked');
    }

    if (outcomesAsked && missingOutcome !== undefined) {
      return t('workflowExecution.findings.finish.missing');
    }

    return undefined;
  })();
  const blockedReasonId = useId();
  const drafts = finish.drafts ?? [];
  const conflicts = workflowRefusalOf(error).draftConflicts.filter(
    (conflict) =>
      draft.droppedDrafts.includes(conflict.dependsOnCancelled) &&
      !draft.droppedDrafts.includes(conflict.kept),
  );
  const remaining = artifactOptions.filter((option) => !draft.artifacts.includes(option.value));
  const optionOf = (value: string) => artifactOptions.find((option) => option.value === value);
  const labelOf = (value: string) => optionOf(value)?.label ?? value;
  const importedSet = new Set(artifactCreation?.importedPaths ?? []);
  const savedFeedbackSet = new Set(artifactCreation?.savedFeedbackPaths ?? []);
  const committedSet = new Set(artifactCreation?.committedPaths ?? []);
  // Only hide the uncommitted warning for paths whose Runtime write confirmed commit.state === 'committed'.
  const externalUncommitted = uncommitted.filter((path) => !committedSet.has(path));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (blocked || pending) {
      return;
    }

    if (unread) {
      formRef.current?.querySelector<HTMLElement>('[data-finish-unread] button')?.focus();

      return;
    }

    if (missingOutcome !== undefined) {
      setOutcomesAsked(true);
      const fields = formRef.current?.querySelector(`[data-finish-finding="${missingOutcome}"]`);
      (
        fields?.querySelector<HTMLElement>('textarea') ??
        fields?.querySelector<HTMLElement>('[role="combobox"]')
      )?.focus();

      return;
    }

    onSubmit();
  };

  const description = (transition: FinishTransition) => {
    const target =
      transition.target.kind === 'terminal'
        ? t('workflowExecution.finish.ends')
        : t('workflowExecution.finish.goesTo', {
            title: transition.targetTitle ?? transition.target.step,
          });

    return [
      target,
      ...(transition.openNotes?.length &&
      transition.unavailable !== 'notes-open' &&
      transition.unavailable !== 'notes-unreadable'
        ? [t('agentNotes.completion.leavesOpen', { count: transition.openNotes.length })]
        : []),
      ...(transition.feedback === 'required'
        ? [t('workflowExecution.finish.feedbackRequiredShort')]
        : []),
    ].join(' · ');
  };

  const changeOpen = (nextOpen: boolean) => {
    if (!nextOpen) {
      setArtifactQuery('');
      focusAttached.current = undefined;
      focusArtifactPicker.current = false;
    }

    onOpenChange(nextOpen);
  };

  const saveAsArtifactButton =
    feedbackTooLong && artifactCreation ? (
      <Button
        key="save-as-artifact"
        type="button"
        variant="primary"
        className="max-sm:flex-1 max-sm:min-h-11"
        disabled={artifactCreation.savingFeedback || pending}
        onClick={() => void artifactCreation.saveFeedbackAsArtifact(draft.feedback)}
      >
        {artifactCreation.savingFeedback
          ? t('workflowExecution.finish.savingAsArtifact')
          : t('workflowExecution.finish.saveAsArtifact')}
      </Button>
    ) : null;

  const cancel = (
    <DialogDismiss key="cancel" className="max-sm:hidden" onClick={() => changeOpen(false)}>
      {t('common.cancel')}
    </DialogDismiss>
  );
  const submitButton = (
    <Button
      key="submit"
      type="submit"
      form={formId}
      variant={saveAsArtifactButton ? 'secondary' : 'primary'}
      className={saveAsArtifactButton ? 'max-sm:min-h-11' : 'max-sm:w-full max-sm:min-h-11'}
      disabled={blocked || pending}
      aria-describedby={blockedReason && !pending ? blockedReasonId : undefined}
    >
      {pending ? t('workflowExecution.finish.finishing') : t('workflowExecution.finish.submit')}
    </Button>
  );

  const numberLocale = i18n.language.startsWith('pl') ? 'pl-PL' : 'en-US';

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent
        closeLabel={t('common.close')}
        className="sm:w-[min(36rem,calc(100vw-2rem))] max-sm:inset-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:w-screen max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0"
        onOpenAutoFocus={(event) => {
          // On desktop (or non-touch), reopen where the owner left off; on touch phones, avoid
          // popping the software keyboard open immediately on dialog open.
          const isTouchPhone = !sideBySide && window.matchMedia('(pointer: coarse)').matches;
          if (!isTouchPhone && draft.transitionId && feedbackRef.current) {
            event.preventDefault();
            feedbackRef.current.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('workflowExecution.finish.title', { step: stepTitle })}</DialogTitle>
          <DialogDescription>
            {t('workflowExecution.finish.description', { attempt: finish.attempt })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="max-sm:flex-1">
          <form ref={formRef} id={formId} noValidate onSubmit={submit} className="grid gap-5">
            {error ? (
              <WorkflowRefusalAlert inDialog error={error} retrySafe specId={specId} />
            ) : null}
            <div className="grid gap-1.5">
              <Typography as="p" variant="label-sm" id={resultLabelId}>
                {t('workflowExecution.finish.result')}
              </Typography>
              <ChoiceList
                mode="single"
                value={draft.transitionId ?? ''}
                onValueChange={(transitionId) => onDraftChange({ ...draft, transitionId })}
                aria-labelledby={resultLabelId}
                options={finish.transitions.map((transition) => ({
                  value: transition.id,
                  label: transitionLabel(transition),
                  description: description(transition),
                }))}
              />
            </div>
            {selected && gates.length > 0 ? (
              <div className="grid gap-2" aria-live="polite">
                <Typography as="p" variant="label-sm">
                  {t('workflowExecution.finish.gatesFor', { result: transitionLabel(selected) })}
                </Typography>
                <GateList
                  gates={gates}
                  label={t('workflowExecution.finish.gatesFor', {
                    result: transitionLabel(selected),
                  })}
                  actionFor={gateActionFor}
                  {...(gateDocument ? { documentFor: gateDocument } : {})}
                  {...(gateTask ? { taskLink: gateTask } : {})}
                />
                {gatesUnmet ? (
                  <Typography as="p" variant="body-sm" className="text-content-secondary">
                    {t('workflowExecution.finish.gatesUnmet')}
                  </Typography>
                ) : rechecked ? (
                  <Typography as="p" variant="body-sm" className="text-content-secondary">
                    {t('workflowExecution.finish.rechecked')}
                  </Typography>
                ) : null}
              </div>
            ) : null}
            {unavailable === 'tasks-open' && selected ? (
              <FinishTasksOpenNote transition={selected} droppedDrafts={draft.droppedDrafts} />
            ) : null}
            {unavailable === 'tasks-undecided' && selected ? (
              <FinishTasksUndecidedNote transition={selected} droppedDrafts={draft.droppedDrafts} />
            ) : null}
            {unavailable === 'task-document-change' ? (
              <Typography as="p" variant="body-sm" className="text-content-secondary">
                {t('workflowExecution.finish.documentChangePending')}
              </Typography>
            ) : null}
            {selected && openFindings.length > 0 ? (
              <FinishFindings
                answers={answers}
                reading={findingsRead?.reading ?? false}
                onRead={() => findingsRead?.retry()}
                history={history}
                drafts={draft.findings}
                onChange={(outcomes) => onDraftChange({ ...draft, findings: outcomes })}
                result={transitionLabel(selected)}
                showProblems={outcomesAsked}
              />
            ) : null}
            {given ? <FinishAnswers summary={given} onOpen={onOpenFindings} /> : null}
            <Field invalid={feedbackMissing || feedbackTooLong}>
              <Field.Label>
                {feedbackRequired
                  ? t('workflowExecution.finish.feedbackRequired')
                  : t('workflowExecution.finish.feedbackOptional')}
              </Field.Label>
              <TextArea
                ref={feedbackRef}
                rows={4}
                value={draft.feedback}
                readOnly={Boolean(artifactCreation?.savingFeedback) || pending}
                onChange={(event) => onDraftChange({ ...draft, feedback: event.target.value })}
                aria-required={feedbackRequired || undefined}
              />
              {feedbackMissing ? (
                <Field.Error role="alert">
                  {t('workflowExecution.finish.feedbackNeeded')}
                </Field.Error>
              ) : feedbackTooLong ? (
                <div className="grid gap-2">
                  <Field.Error role="alert">
                    {t('workflowExecution.finish.feedbackTooLong', {
                      max: TASK_STATUS_REASON_MAX_LENGTH,
                      current: feedbackLength,
                    })}
                  </Field.Error>
                  {artifactCreation ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        disabled={artifactCreation.savingFeedback || pending}
                        onClick={() => void artifactCreation.saveFeedbackAsArtifact(draft.feedback)}
                      >
                        {artifactCreation.savingFeedback
                          ? t('workflowExecution.finish.savingAsArtifact')
                          : t('workflowExecution.finish.saveAsArtifact')}
                      </Button>
                    </div>
                  ) : null}
                  {artifactCreation?.saveFeedbackError ? (
                    <InlineNote tone="danger" announce="alert">
                      {artifactCreation.saveFeedbackError}
                      {artifactCreation.saveFeedbackCanRetry ? (
                        <>
                          {' '}
                          <TextAction onClick={() => void artifactCreation.retrySaveFeedback()}>
                            {t('workflowExecution.finish.tryAgain')}
                          </TextAction>
                        </>
                      ) : null}
                    </InlineNote>
                  ) : null}
                </div>
              ) : showFeedbackCounter ? (
                <Typography
                  as="span"
                  variant="body-sm"
                  className="text-right tabular-nums text-content-muted"
                >
                  {t('workflowExecution.finish.feedbackLimit', {
                    current: feedbackLength.toLocaleString(numberLocale),
                    max: TASK_STATUS_REASON_MAX_LENGTH.toLocaleString(numberLocale),
                  })}
                </Typography>
              ) : null}
            </Field>
            <div className="grid gap-2.5">
              <div className="flex items-center gap-2">
                <Typography as="p" variant="label-sm">
                  {t('workflowExecution.finish.artifacts')}
                </Typography>
                {draft.artifacts.length > 0 ? (
                  <Typography
                    as="span"
                    variant="body-sm"
                    className="tabular-nums text-content-muted"
                  >
                    {draft.artifacts.length}
                  </Typography>
                ) : null}
              </div>
              {draft.artifacts.length > 0 ? (
                <ul
                  className="grid gap-1.5 rounded-control border border-border-subtle bg-surface-subtle p-2"
                  aria-label={t('workflowExecution.finish.attached')}
                >
                  {draft.artifacts.map((artifact) => {
                    const option = optionOf(artifact);
                    const label = labelOf(artifact);
                    const isImported = importedSet.has(artifact);
                    const isSavedFeedback = savedFeedbackSet.has(artifact);
                    const statusNote = isSavedFeedback
                      ? t('workflowExecution.finish.savedArtifactNote')
                      : option?.authoring === 'draft'
                        ? t('workflowExecution.finish.staysDraftNote')
                        : undefined;

                    return (
                      <li
                        key={artifact}
                        className="flex min-h-10 min-w-0 items-center gap-2 rounded-control px-2 py-1 text-body-sm"
                      >
                        <DocumentIcon
                          className="size-4 shrink-0 text-content-muted"
                          aria-hidden="true"
                        />
                        <span className="grid min-w-0 flex-1 gap-0.5">
                          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <span className="break-words font-medium text-content-primary">
                              {label}
                            </span>
                            {isImported ? (
                              <Badge tone="info" size="compact">
                                {t('workflowExecution.finish.importedBadge')}
                              </Badge>
                            ) : isSavedFeedback ? (
                              <Badge tone="info" size="compact">
                                {t('workflowExecution.finish.savedBadge')}
                              </Badge>
                            ) : null}
                          </span>
                          {label !== artifact ? <WrappablePath path={artifact} /> : null}
                          {statusNote ? (
                            <span className="text-content-secondary">{statusNote}</span>
                          ) : null}
                        </span>
                        <IconButton
                          ref={(node) => {
                            if (node && focusAttached.current === artifact) {
                              focusAttached.current = undefined;
                              node.focus();
                            }
                          }}
                          icon="close"
                          size="sm"
                          variant="ghost"
                          aria-label={t('workflowExecution.finish.removeArtifact', {
                            name: label === artifact ? artifact : `${label} (${artifact})`,
                          })}
                          onClick={() => {
                            focusArtifactPicker.current = true;
                            onDraftChange({
                              ...draft,
                              artifacts: draft.artifacts.filter((value) => value !== artifact),
                            });
                          }}
                        />
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {externalUncommitted.length > 0 ? (
                <InlineNote
                  tone="attention"
                  {...(error ? { icon: null } : {})}
                  data-finish-uncommitted=""
                >
                  {t('git.finish.uncommitted', {
                    count: externalUncommitted.length,
                    names: externalUncommitted
                      .map((path) => path.slice(path.lastIndexOf('/') + 1))
                      .join(', '),
                  })}
                  {onCommitFirst ? (
                    <>
                      {' '}
                      <TextAction onClick={onCommitFirst}>{t('git.finish.commitFirst')}</TextAction>
                    </>
                  ) : null}
                </InlineNote>
              ) : null}
              {artifactCreation?.importSkipped ? (
                <InlineNote tone="attention">{artifactCreation.importSkipped}</InlineNote>
              ) : null}
              {artifactCreation?.importError ? (
                <InlineNote tone="danger" announce="alert">
                  {artifactCreation.importError}
                  {artifactCreation.importCanRetry ? (
                    <>
                      {' '}
                      <TextAction onClick={() => void artifactCreation.retryImport()}>
                        {t('workflowExecution.finish.tryAgain')}
                      </TextAction>
                    </>
                  ) : null}
                </InlineNote>
              ) : null}
              {remaining.length > 0 || artifactCreation ? (
                <div className="flex items-center gap-2">
                  {remaining.length > 0 ? (
                    <div className="min-w-0 flex-1">
                      <Combobox
                        inputRef={(node) => {
                          if (node && focusArtifactPicker.current) {
                            focusArtifactPicker.current = false;
                            node.focus();
                          }
                        }}
                        value={null}
                        inputValue={artifactQuery}
                        onInputChange={setArtifactQuery}
                        aria-label={t('workflowExecution.finish.attach')}
                        placeholder={t('workflowExecution.finish.findArtifact')}
                        labels={{
                          showOptions: t('common.options.show'),
                          noResults: t('common.options.noResults'),
                          loading: t('common.options.loading'),
                          searchPlaceholder: t('common.options.search'),
                        }}
                        onValueChange={(value) => {
                          setArtifactQuery('');
                          if (value === null) {
                            return;
                          }

                          if (remaining.length === 1) {
                            focusAttached.current = value;
                          }

                          onDraftChange({
                            ...draft,
                            artifacts: draft.artifacts.includes(value)
                              ? draft.artifacts
                              : [...draft.artifacts, value],
                          });
                        }}
                      >
                        {remaining.map((option) => (
                          <ComboboxItem
                            key={option.value}
                            value={option.value}
                            textValue={`${option.label} ${option.value}`}
                            description={option.label !== option.value ? option.value : undefined}
                          >
                            {option.label}
                          </ComboboxItem>
                        ))}
                      </Combobox>
                    </div>
                  ) : null}
                  {artifactCreation ? (
                    <>
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        className="sr-only"
                        aria-hidden="true"
                        tabIndex={-1}
                        onChange={(event) => {
                          const files = event.target.files ? Array.from(event.target.files) : [];
                          event.target.value = '';
                          if (files.length > 0) {
                            void artifactCreation.importFiles(files);
                          }
                        }}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        leadingIcon="upload"
                        labelOverflow="nowrap"
                        className="shrink-0 max-sm:min-h-11"
                        disabled={artifactCreation.importing || pending}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        {artifactCreation.importing
                          ? t('workflowExecution.finish.importing')
                          : t('workflowExecution.finish.importFile')}
                      </Button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
            {producesTasks && drafts.length > 0 ? (
              <fieldset className="grid gap-2">
                <legend className="text-label-sm font-medium text-content-primary">
                  {t('workflowExecution.finish.drafts')}
                </legend>
                <Typography as="p" variant="body-sm" className="text-content-secondary">
                  {t('workflowExecution.finish.draftsHint')}
                </Typography>
                {drafts.map((proposal) => {
                  const neededBy = conflicts
                    .filter((conflict) => conflict.dependsOnCancelled === proposal.id)
                    .map((conflict) => conflict.kept);

                  return (
                    <div key={proposal.id} className="grid gap-1">
                      <CheckboxField
                        label={`${proposal.id} · ${proposal.title}`}
                        checked={!draft.droppedDrafts.includes(proposal.id)}
                        onCheckedChange={(checked) =>
                          onDraftChange({
                            ...draft,
                            droppedDrafts:
                              checked === true
                                ? draft.droppedDrafts.filter((id) => id !== proposal.id)
                                : [...draft.droppedDrafts, proposal.id],
                          })
                        }
                      />
                      {neededBy.length > 0 ? (
                        <InlineNote tone="danger">
                          {t('workflowExecution.finish.draftNeeded', {
                            draft: proposal.id,
                            kept: neededBy.join(', '),
                          })}
                        </InlineNote>
                      ) : null}
                    </div>
                  );
                })}
              </fieldset>
            ) : producesTasks ? (
              <Typography as="p" variant="body-sm" className="text-content-secondary">
                {t('workflowExecution.finish.keepsTasks')}
              </Typography>
            ) : null}
          </form>
        </DialogBody>
        <DialogFooter className="flex-col sm:items-center max-sm:flex-row max-sm:flex-wrap max-sm:justify-end">
          {openFindings.length > 0 || (blockedReason && !pending && !saveAsArtifactButton) ? (
            <div className="grid min-w-0 gap-1 sm:flex-1 sm:self-center max-sm:w-full">
              {openFindings.length > 0 ? (
                <Typography
                  as="p"
                  variant="body-sm"
                  role="status"
                  className="text-content-secondary"
                  data-finish-decided=""
                >
                  {t('workflowExecution.findings.finish.decided', {
                    count: openFindings.length - undecided.length,
                    total: openFindings.length,
                  })}
                </Typography>
              ) : null}
              {blockedReason && !pending && !saveAsArtifactButton ? (
                <InlineNote id={blockedReasonId} icon={null}>
                  {blockedReason}
                </InlineNote>
              ) : null}
            </div>
          ) : null}
          {sideBySide
            ? [cancel, saveAsArtifactButton, submitButton].filter(Boolean)
            : [saveAsArtifactButton, submitButton].filter(Boolean)}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
