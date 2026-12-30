import { useTranslation } from 'react-i18next';
import { Button, Typography } from '@nevo/ui';
import type { TaskResourceFacts } from '@nevo/specflow-contracts/tasks';
import type { ActiveWork, RecentResult } from '@nevo/specflow-contracts/specs/workspace';
import type { GateStatus, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { useTaskDocumentOperations } from '../authoring/useTaskDocumentOperations';
import { RefusalAlert } from '../authoring/RefusalAlert';
import type { GateAction } from './GateList';
import { goToHeading } from './goToHeading';
import { documentGateFix, notesGateFix } from './presentation';
import { taskStepPositionOf, useIsBeingClosed, useTaskStepTitles } from '../read-model';
import { WorkflowNow } from './WorkflowNow';
import type { FeedbackRef } from './feedback/feedbackRef';
import type { NamedFindings } from './findings/findingsModel';
import { useRefreshFailed } from '../../specs/read-model';
import { useTaskActions } from '../authoring/useTaskAuthoring';
import { taskAuthoringKeys } from '../authoring/queries';
import { isCheckoutInUse } from './agent/agentAttempt';
import { useWorkflowHistory } from './agent/useWorkflowHistory';
import { historyResultsOf } from './now/lastCompleted';
import { NowLastCompleted } from './now/NowLastCompleted';
import { NowStaleProvider } from './now/nowStale';
import { useCheckoutFollowsWork } from './specification/useCheckoutFollowsWork';
import { attemptChangesIn, type OpenCommitChanges } from './changes/commitChanges';

/** The Task Now block's heading: a link to the Task's decision lands on it (`#` anchor). */
export const TASK_NOW_HEADING = 'task-workflow-heading';

const NO_WORKS: readonly ActiveWork[] = [];

/** The Task's lifecycle primary (Approve or Resume), when the projection allows one. */
export interface LifecyclePrimary {
  readonly label: string;
  readonly busy: boolean;
  readonly onPress: () => void;
}

export interface TaskNowProps {
  readonly specId: string;
  readonly taskId: string;
  readonly typeTitle: string;
  readonly resource: TaskResourceFacts;
  readonly projection: WorkflowActionProjection;
  readonly primary?: LifecyclePrimary;
  readonly onCancelTask?: () => void;
  readonly onRemoveTask?: () => void;
  readonly onOpenDocument: (documentId: string) => void;
  /** Opens the Task history (the attempt link; the page header's history action has it too). */
  readonly onOpenHistory?: () => void;
  /** Opens the Task's Workflow inspector (the header's "Workflow"). */
  readonly onOpenWorkflow?: () => void;
  /** Opens a hand-off's feedback in the shared Feedback view ("View feedback"). */
  readonly onOpenFeedback?: (ref: FeedbackRef) => void;
  /** Opens the full Review result panel for a pending confirmation. */
  readonly onReviewResult?: (ref: {
    readonly step: string;
    readonly attempt: number;
    readonly result: string;
  }) => void;
  /** Opens the Task's review findings ("View findings"). */
  readonly onOpenFindings?: (named?: NamedFindings) => void;
  /** Opens the Specification's Notes page on its open notes (an unmet `notes` gate's fix). */
  readonly onOpenNotes?: () => void;
  /** Opens a committed attempt's changes ("View changes" of Last completed and the hand-off). */
  readonly onViewChanges?: OpenCommitChanges;
}

/** The step id a position stands on or starts next (none once the run ended). */
function stepIdOf(position: WorkflowActionProjection['position']): string | undefined {
  switch (position.kind) {
    case 'active':
    case 'awaiting-confirmation':
    case 'waiting':
      return position.step.id;
    case 'ready':
      return position.next.step.id;
    case 'not-started':
      return position.preview.firstStep;
    case 'blocked':
      return position.next?.step.id ?? position.preview?.firstStep;
    case 'terminal':
      return undefined;
  }
}

/**
 * The Now block of a Task, compact (owner, 2026-12-11): the step as its heading with "n / m" and
 * Workflow, the state with the one main action (Approve or Resume while the Task is a draft or on
 * hold), unmet exit gates, then Last completed. The step's instructions are the Workflow's. An unmet exit gate whose document
 * exists makes opening it the main action, with Finish step beside it; a missing Task document of
 * an exit gate is created from the gate and opened in the Secondary editor, and the finish draft
 * is kept meanwhile. Return to an earlier step is in the Workflow inspector.
 */
export function TaskNow({
  specId,
  taskId,
  typeTitle,
  resource,
  projection,
  primary,
  onCancelTask,
  onRemoveTask,
  onOpenDocument,
  onOpenHistory,
  onOpenWorkflow,
  onOpenFeedback,
  onReviewResult,
  onOpenFindings,
  onOpenNotes,
  onViewChanges,
}: TaskNowProps) {
  const { t } = useTranslation();
  const documents = useTaskDocumentOperations(specId, taskId);
  const isBeingClosed = useIsBeingClosed(specId);
  // The Task's projection read (the page's own query): two failed reads in a row make NOW stale
  // (F6); one changes nothing.
  const read = useTaskActions(specId, taskId);
  const stale = useRefreshFailed({
    queryKey: taskAuthoringKeys.taskActions(specId, taskId),
    isError: read.isError,
    hasData: read.data !== undefined,
    dataUpdatedAt: read.dataUpdatedAt,
    errorUpdateCount: read.errorUpdateCount,
  });
  // The attempts of the other Tasks change the checkout only while the projection says it is in use.
  useCheckoutFollowsWork(specId, NO_WORKS, projection.attemptCommit, isCheckoutInUse(projection));
  // Last completed (B1): the Task's history under the record rule the workspace applies; a result
  // that waits for the owner is the step's own row, never a completed one.
  const history = useWorkflowHistory({ specId, taskId });
  const { position } = projection;
  const results = history.data
    ? historyResultsOf(
        history.data,
        { taskId, taskTitle: '' },
        position.kind === 'awaiting-confirmation'
          ? { step: position.step.id, attempt: position.attempt.number }
          : undefined,
      )
    : [];
  // The step's place among its Task type's work steps, from the Specification read.
  const { taskTypes } = useTaskStepTitles(specId);
  const stepId = stepIdOf(position);
  const place = stepId ? taskStepPositionOf(taskTypes, resource.type, stepId) : undefined;
  const documentPath = (documentId: string) =>
    resource.documents.find((document) => document.id === documentId)?.path;

  const gateAction = (gate: GateStatus): GateAction | undefined => {
    const notes = notesGateFix(t, gate);
    if (notes) {
      return onOpenNotes ? { ...notes, onSelect: () => onOpenNotes() } : undefined;
    }

    if (gate.type !== 'document' || gate.scope.kind !== 'task' || gate.scope.taskId !== taskId) {
      return undefined;
    }

    if (gate.documentId && gate.reason !== 'no-document') {
      const documentId = gate.documentId;

      return {
        ...documentGateFix(t, gate, documentPath(documentId) ?? documentId),
        onSelect: () => onOpenDocument(documentId),
      };
    }

    if (gate.reason !== 'no-document') {
      return undefined;
    }

    return {
      label: t('workflowExecution.gate.createDocument', { type: gate.documentType }),
      onSelect: () =>
        documents.create.mutate(
          { path: `${gate.documentType}.md`, type: gate.documentType },
          {
            onSuccess: (result) => {
              const created = result.documents[0];
              if (created) {
                onOpenDocument(created.id);
              }
            },
          },
        ),
    };
  };

  return (
    <NowStaleProvider value={stale}>
      <div className="grid gap-3 pb-6 @max-[40rem]/app-content:pb-0" data-task-now="">
        <WorkflowNow
          subject={{ specId, taskId }}
          projection={projection}
          headingId={TASK_NOW_HEADING}
          links={{
            context: () => goToHeading('task-context-heading'),
            dependencies: () => goToHeading('task-dependencies-heading'),
            ...(onOpenHistory ? { attempt: onOpenHistory } : {}),
            ...(onOpenFeedback ? { feedback: onOpenFeedback } : {}),
            ...(onReviewResult ? { reviewResult: onReviewResult } : {}),
            ...(onOpenFindings ? { findings: onOpenFindings } : {}),
            ...(onViewChanges ? { changes: onViewChanges } : {}),
            // The agent's paths are checkout-relative; the Task's documents are its folder's.
            document: (path) => {
              const document = resource.documents.find((item) => path.endsWith(`/${item.path}`));
              if (document) {
                onOpenDocument(document.id);
              }

              return document !== undefined;
            },
            canOpenDocument: (path) =>
              resource.documents.some((item) => path.endsWith(`/${item.path}`)),
          }}
          primaryAction={
            primary ? (
              <Button onClick={primary.onPress} disabled={primary.busy}>
                {primary.label}
              </Button>
            ) : isBeingClosed && position.kind !== 'terminal' ? (
              // Why there is nothing to do.
              <Typography as="p" variant="body-sm" className="text-content-muted">
                {t('git.next.closing.title')}
              </Typography>
            ) : undefined
          }
          firstStart={{
            taskId,
            typeTitle,
            ...(onCancelTask ? { onCancelTask } : {}),
            ...(onRemoveTask ? { onRemoveTask } : {}),
          }}
          artifactOptions={resource.documents.map((document) => ({
            value: document.path,
            label: document.path,
          }))}
          gateAction={gateAction}
          gateDocument={(gate) =>
            gate.type === 'document' &&
            gate.scope.kind === 'task' &&
            gate.scope.taskId === taskId &&
            gate.documentId
              ? documentPath(gate.documentId)
              : undefined
          }
          stepHeading={place ? { count: `${place.position} / ${place.total}` } : {}}
          {...(resource.status === 'on-hold'
            ? {
                hold: resource.statusChange?.reason ? { reason: resource.statusChange.reason } : {},
              }
            : {})}
          {...(onOpenWorkflow ? { onOpenWorkflow } : {})}
          {...(results.length > 0
            ? {
                lastCompleted: (
                  <NowLastCompleted
                    items={results}
                    specId={specId}
                    showSubject={false}
                    {...(onViewChanges
                      ? {
                          // The result's commit, from the Task's history (the full sha).
                          changesOf: (item: RecentResult) =>
                            attemptChangesIn(specId, history.data, item.step.id, item.attempt),
                          onViewChanges,
                        }
                      : {})}
                    {...(onOpenFeedback
                      ? {
                          onOpenFeedback: (item) =>
                            onOpenFeedback({ step: item.step.id, attempt: item.attempt }),
                        }
                      : {})}
                  />
                ),
              }
            : {})}
        />
        {documents.create.isError ? <RefusalAlert error={documents.create.error} /> : null}
      </div>
    </NowStaleProvider>
  );
}
