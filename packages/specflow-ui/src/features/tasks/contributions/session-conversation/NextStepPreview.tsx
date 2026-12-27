import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AppContent, ScrollArea, Spinner, Typography, defineSecondaryStack } from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { TextAction } from '../../../../shared/actions';
import { translateNow } from '../../../../i18n/message';
import { useManualStepStart } from '../../execution/useWorkflowCommands';
import { WorkflowRefusalAlert } from '../../execution/WorkflowRefusalAlert';
import { ExecutionSplitButton } from '../../execution/agent/ExecutionSplitButton';
import { ExecutionTargetLine } from '../../execution/agent/ExecutionTargetLine';
import { movedOnLine, nextStepOffer, whoLine } from './nextStep';
import {
  openSubjectLabel,
  sessionAttemptEnd,
  useShowStep,
  useSubjectProjection,
  type SessionAttempt,
} from './sessionStepState';
import { useCommitGitHold, useNextStepGitHolds } from './useNextStepGitHolds';
import { useNextStepStart } from './useNextStepStart';

/**
 * The next step the Session's notice named, opened from its title: the step it was then, never
 * another one (a preview whose step is no longer next says so instead of switching to the new one).
 */
export interface NextStepPreviewRoot {
  readonly sessionId: string;
  readonly specId: string;
  readonly taskId?: string | undefined;
  readonly collection: 'current' | 'archive';
  /** The Session's own step attempt, whose outcome led to this next step. */
  readonly sessionStep: { readonly stepId: string; readonly attempt: number };
  readonly nextStepId: string;
  /** Its name as the notice showed it: the preview's title once the workflow moved on. */
  readonly nextStepTitle: string;
  /** The owner manages the Session: Run with agent is theirs to click. */
  readonly canManage: boolean;
}

interface NextStepPreviewData {
  readonly root: NextStepPreviewRoot;
  readonly projection: WorkflowActionProjection;
  readonly refetch: () => unknown;
}

/** One titled part of the preview, as the brief's own sections. */
function PreviewSection({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title} className="grid min-w-0 gap-1.5">
      <Typography as="h3" variant="section-label">
        {title}
      </Typography>
      {children}
    </section>
  );
}

/**
 * The next step, readable in full where the notice above the Composer stays short: its name, who
 * does it, its purpose, how it runs, the way to the step and Run with agent with the notice's own
 * dialog, rules and intent. While the step is still the workflow's next one; once it is not, why,
 * and only the way to the step.
 */
function NextStepScreen({ data }: { readonly data: NextStepPreviewData }) {
  const { t } = useTranslation();
  const { root, projection, refetch } = data;
  const { sessionId, specId, taskId, collection, canManage } = root;
  const attempt: SessionAttempt = {
    sessionId,
    specId,
    taskId,
    stepId: root.sessionStep.stepId,
    attempt: root.sessionStep.attempt,
  };
  // Still the step the Session's attempt handed over to: the same check as the notice's.
  const handedOver = sessionAttemptEnd(projection, attempt) === 'handoff';
  const gitHolds = useNextStepGitHolds(specId, projection, { enabled: handedOver });
  const offer = handedOver ? nextStepOffer(projection, sessionId, gitHolds) : undefined;
  const current = offer?.next.step.id === root.nextStepId ? offer : undefined;
  const commitHold = useCommitGitHold(specId, projection, {
    enabled: current?.held === 'attempt-commit-pending',
  });
  // No reading of its own: the Session's notice under it reads this same projection again (the
  // preview opens only from it, within the Session), and the cache it shares brings the changes.
  const start = useNextStepStart({
    place: 'next-step-preview',
    sessionId,
    specId,
    taskId,
    enabled: collection === 'current',
    refetch,
  });
  const showStep = useShowStep(specId, taskId, collection);
  const manualStart = useManualStepStart(
    taskId === undefined ? { specId } : { specId, taskId },
    projection,
    showStep,
  );

  const quiet = 'text-content-secondary';

  return (
    <AppContent className="h-full w-full" data-next-step-preview="">
      <ScrollArea
        className="min-h-0 w-full flex-1"
        contentClassName="grid gap-5 px-4 pt-4 pb-6"
        scrollMemoryId="preview"
      >
        <div className="grid gap-1">
          <Typography
            as="h2"
            variant="title-sm"
            className="text-content-primary [overflow-wrap:anywhere]"
          >
            {current?.title ?? root.nextStepTitle}
          </Typography>
          <Typography as="p" variant="body-sm" className={`${quiet} [overflow-wrap:anywhere]`}>
            {current
              ? whoLine(t, current.next)
              : t('workflowExecution.sessionNotice.preview.notNext', {
                  step: root.nextStepTitle,
                })}
          </Typography>
        </div>
        {current ? (
          <>
            {current.next.step.purpose ? (
              <PreviewSection title={t('workflowExecution.sessionNotice.preview.purpose')}>
                <Typography
                  as="p"
                  variant="body-md"
                  className="whitespace-pre-wrap text-content-primary [overflow-wrap:anywhere]"
                >
                  {current.next.step.purpose}
                </Typography>
              </PreviewSection>
            ) : null}
            <PreviewSection title={t('workflowExecution.sessionNotice.preview.execution.title')}>
              <ExecutionTargetLine specId={specId} target={current.target} showWorkMode />
            </PreviewSection>
          </>
        ) : (
          <Typography as="p" variant="body-md" className="text-content-primary">
            {movedOnLine(t, projection, attempt)}
          </Typography>
        )}
        {current && projection.handoff?.kind === 'transition' ? (
          // The whole of what the notice cuts on a narrow screen, where nothing hovers.
          <PreviewSection title={t('workflowExecution.sessionNotice.preview.previous')}>
            <Typography
              as="p"
              variant="body-md"
              className="text-content-primary [overflow-wrap:anywhere]"
            >
              {t('workflowExecution.sessionNotice.preview.previousResult', {
                step: projection.handoff.from.title,
                result: projection.handoff.label ?? projection.handoff.transition,
              })}
            </Typography>
          </PreviewSection>
        ) : null}
        {current?.held ? (
          <Typography as="p" variant="body-sm" className={`flex items-center gap-2 ${quiet}`}>
            {current.held === 'attempt-commit-pending' && !commitHold ? (
              <Spinner size="sm" />
            ) : null}
            {commitHold && projection.attemptCommit
              ? t('workflowExecution.attemptCommit.waits', {
                  step: projection.attemptCommit.stepTitle ?? projection.attemptCommit.step,
                })
              : current.held === 'attempt-commit-pending'
                ? t('workflowExecution.sessionNotice.next.heldPending')
                : current.held === 'held-suspension'
                  ? t('workflowExecution.sessionNotice.next.heldSuspension')
                  : t('workflowExecution.sessionNotice.next.heldFailed')}
          </Typography>
        ) : null}
        {manualStart.isError ? (
          <WorkflowRefusalAlert error={manualStart.error} specId={specId} />
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* The notice's own way to the subject, named the same and without a chevron. */}
          <TextAction className="w-fit text-body-sm" onClick={showStep}>
            {openSubjectLabel(t, taskId)}
          </TextAction>
          {current?.canRun && canManage ? (
            <ExecutionSplitButton
              specId={specId}
              target={current.target}
              viewedSessionId={sessionId}
              hasAgentOption={current.hasAgent}
              {...(current.target.gitOperation ? { primaryVariant: 'secondary' as const } : {})}
              manualDisabled={manualStart.isPending}
              manualBusy={manualStart.isPending}
              onSelectAgent={(selection) =>
                start.run({ ...current.start, ...(selection ? { session: selection } : {}) })
              }
              onExecuteManual={manualStart.execute}
            />
          ) : null}
        </div>
      </ScrollArea>
      {start.dialog}
    </AppContent>
  );
}

/**
 * The next step's preview: a tab of the existing Secondary from the split width (one per Session and
 * step: opening it again shows the same tab), a screen over the Session below it (Back returns to
 * the conversation as it was), as the brief's "Show what the agent received".
 */
export const nextStepPreviewStack = defineSecondaryStack<
  NextStepPreviewRoot,
  NextStepPreviewData,
  { step: Record<string, never> }
>({
  id: 'session-next-step',
  initial: 'step',
  instanceId: (root) => `${root.sessionId}:${root.nextStepId}`,
  tabLabel: () => translateNow('workflowExecution.sessionNotice.preview.title'),
  useData: (root) => {
    const read = useSubjectProjection(root.specId, root.taskId, root.collection === 'current');
    if (read.data) {
      return { status: 'ready', data: { root, projection: read.data, refetch: read.refetch } };
    }

    return read.isError
      ? { status: 'error', retry: () => void read.refetch() }
      : { status: 'loading' };
  },
  screens: {
    step: {
      get title() {
        return translateNow('workflowExecution.sessionNotice.preview.title');
      },
      component: NextStepScreen,
    },
  },
});
