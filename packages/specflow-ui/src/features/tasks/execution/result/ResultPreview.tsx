import { useId, useState, type ComponentProps, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AppContent,
  InlineNote,
  ScrollArea,
  Typography,
  defineSecondaryStack,
  useAppContentScrollOwner,
  useSecondaryNavigation,
  useSecondaryStack,
  useWorkspaceCapabilities,
} from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { TextAction } from '../../../../shared/actions';
import { useFixedFooterHeight } from '../../../../shared/fixed-footer/useFixedFooterHeight';
import { translateNow } from '../../../../i18n/message';
import type { WorkflowSubjectRef } from '../api';
import { LastHandoff } from '../progress/LastHandoff';
import { handoffCommitOf } from '../progress/handoffView';
import { changesStack } from '../../../git';
import { actorLabel, formatWhen, transitionLabel } from '../presentation';
import { useAgentTitles } from '../agent/modelTitles';
import { usePolling } from '../agent/usePolling';
import { useConfirmationAttemptCommit } from '../agent/useAttemptCommit';
import { useAgentAttemptCommands } from '../agent/useAgentAttemptCommands';
import { useResultConfirmation } from '../agent/useResultConfirmation';
import { ConfirmApplies, NotDeliveredMessages } from '../agent/ConfirmationParts';
import { TaskList } from '../agent/AttemptChanges';
import { ResultArtifactsList } from '../agent/ResultArtifactsList';
import { WorkflowRefusalAlert } from '../WorkflowRefusalAlert';
import type { NowLinks } from '../StartBlockerLines';
import { useSpecificationTask } from '../../useSpecificationTask';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import { documentReadingStack, taskDocumentScope } from '../../../documents';
import { openSubjectLabel, useShowStep, useSubjectProjection } from './subjectNavigation';

/**
 * The agent's result the Session's notice, Specification Overview, or Task offers to confirm:
 * opened from Review result (a preview whose result no longer waits says so instead).
 */
export interface ResultPreviewRoot {
  readonly sessionId?: string | undefined;
  readonly specId: string;
  readonly taskId?: string | undefined;
  readonly collection: 'current' | 'archive';
  /** The step and attempt whose result waits for the owner; omitted when opening from ActiveWork. */
  readonly stepId?: string | undefined;
  readonly attempt?: number | undefined;
  /** The result's name as the notice showed it: the preview's title once it no longer waits. */
  readonly result: string;
  /** True when opened from the subject's own screen (Task / Overview), omitting "Open task". */
  readonly onSubjectScreen?: boolean | undefined;
}

interface ResultPreviewData {
  readonly root: ResultPreviewRoot;
  readonly projection: WorkflowActionProjection;
}

/** The panel's heading; it takes the focus of Withdraw, which goes. */
const headingClass =
  'rounded-control-inline text-content-primary [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-focus-ring';

/** One titled part of the preview, as the next step's preview has them. */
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

/** The Tasks Confirm decides on, each leading to its page; nothing without any. */
function DecidedTasks({
  title,
  ...list
}: { readonly title: string } & ComponentProps<typeof TaskList>) {
  return list.tasks.length > 0 ? (
    <section aria-label={title} className="grid min-w-0 gap-0.5">
      <Typography as="h4" variant="label-sm" className="text-content-secondary">
        {title}
      </Typography>
      <TaskList {...list} />
    </section>
  ) : null;
}

/** The documents of a draft Task as they are now, each read over the result: Back returns to it. */
function DraftDocuments({ specId, taskId }: { readonly specId: string; readonly taskId: string }) {
  const stack = useSecondaryStack();
  const task = useSpecificationTask(specId, taskId);

  return (task.data?.resource.documents ?? []).map(({ id, path }) => {
    const name = path.split('/').at(-1) ?? id;

    return (
      <TextAction
        key={id}
        className="ml-2 font-normal"
        aria-label={`${name} ${task.data?.task.title ?? taskId}`}
        onClick={() =>
          void stack.navTo(documentReadingStack, {
            scope: taskDocumentScope(specId, taskId),
            documentId: id,
            name,
          })
        }
      >
        {name}
      </TextAction>
    );
  });
}

type Confirmation = Extract<
  WorkflowActionProjection['position'],
  { kind: 'awaiting-confirmation' }
>;

/** The result still waits for the owner: matching the requested step/attempt when specified. */
function waitingConfirmation(
  projection: WorkflowActionProjection,
  root: ResultPreviewRoot,
): Confirmation | undefined {
  const { position } = projection;
  if (position.kind !== 'awaiting-confirmation') {
    return undefined;
  }

  if (root.stepId !== undefined && position.step.id !== root.stepId) {
    return undefined;
  }

  if (root.attempt !== undefined && position.attempt.number !== root.attempt) {
    return undefined;
  }

  return position;
}

/** The decision, always in reach at the bottom of the panel; the result scrolls behind it. */
function ResultActions({ children }: { readonly children: ReactNode }) {
  const scrollOwner = useAppContentScrollOwner();
  const [fixed, setFixed] = useState<HTMLDivElement | null>(null);
  const height = useFixedFooterHeight(fixed, scrollOwner?.element ?? null);

  if (!scrollOwner) {
    return (
      <div
        data-result-actions=""
        className="mt-auto flex shrink-0 flex-wrap gap-2 border-t border-border-subtle bg-surface-elevated px-4 py-3"
      >
        {children}
      </div>
    );
  }

  // The stacked page scrolls as a whole and clips a sticky footer, so this one is fixed, as the
  // Session Composer and the Create form's footer are.
  return (
    <>
      <div aria-hidden="true" className="shrink-0" style={{ height }} />
      <div
        ref={setFixed}
        data-result-actions=""
        className="workspace-docked-bar fixed inset-x-0 bottom-0 z-20 flex flex-wrap gap-2 border-t border-border-subtle px-4 pt-3"
        style={{ paddingBottom: 'var(--workspace-overlay-bottom, 0.75rem)' }}
      >
        {children}
      </div>
    </>
  );
}

/**
 * Standalone Review result screen: summary, hand-off commit, all artifacts, decision impact, and
 * unified Confirm/Reject controls via `useResultConfirmation` (shared with Task Now & Session).
 */
function ResultScreen({ data }: { readonly data: ResultPreviewData }) {
  const { t, i18n } = useTranslation();
  const { root, projection } = data;
  const { specId, taskId, collection } = root;
  const subject: WorkflowSubjectRef = taskId === undefined ? { specId } : { specId, taskId };
  const stack = useSecondaryStack();
  const titles = useAgentTitles(specId);
  const navigation = useSecondaryNavigation();
  const { supportsSplit } = useWorkspaceCapabilities();
  const commands = useAgentAttemptCommands(subject);
  const headingId = useId();
  const resultConfirmation = useResultConfirmation({
    projection,
    commands,
    focusId: headingId,
  });
  const committed = handoffCommitOf(t, useConfirmationAttemptCommit(subject, projection));
  const commit = committed?.line;
  const changes = committed?.changes;
  const showStep = useShowStep(specId, taskId, collection);
  const task = useSpecificationTask(specId, taskId ?? '', undefined, taskId !== undefined);
  const workspace = useSpecificationWorkspace(specId);
  const confirmation = waitingConfirmation(projection, root);
  const documentScope = taskId === undefined ? specId : taskDocumentScope(specId, taskId);
  const documentOf = (path: string): { readonly id: string; readonly name: string } | undefined => {
    if (taskId === undefined) {
      const doc = workspace.data?.documents.find(
        (item) =>
          path === item.id || path.endsWith(`/${item.id}`) || path.endsWith(`/${item.title}`),
      );

      return doc ? { id: doc.id, name: doc.title } : undefined;
    }

    const doc = task.data?.resource.documents.find(
      (item) => path === item.path || path.endsWith(`/${item.path}`),
    );

    return doc ? { id: doc.id, name: doc.path.split('/').at(-1) ?? doc.id } : undefined;
  };

  const links: NowLinks = {
    document: (path) => {
      const document = documentOf(path);
      if (document) {
        void stack.navTo(documentReadingStack, {
          scope: documentScope,
          documentId: document.id,
          name: document.name,
        });
      }

      return document !== undefined;
    },
  };
  const quiet = 'text-content-secondary';
  const openSubject =
    root.onSubjectScreen === true ? null : (
      <TextAction className="w-fit text-body-sm" onClick={showStep}>
        {openSubjectLabel(t, taskId)}
      </TextAction>
    );

  if (!confirmation) {
    return (
      <AppContent className="flex min-h-full w-full flex-1 flex-col" data-result-preview="">
        <ScrollArea
          className="min-h-0 w-full flex-1"
          contentClassName="grid gap-5 px-4 pt-4 pb-6"
          scrollMemoryId="result"
        >
          <Typography
            as="h2"
            variant="title-sm"
            className={headingClass}
            id={headingId}
            tabIndex={-1}
          >
            {root.result}
          </Typography>
          <Typography as="p" variant="body-md" className="text-content-primary">
            {t('workflowExecution.sessionNotice.result.notWaiting')}
          </Typography>
          {openSubject}
        </ScrollArea>
      </AppContent>
    );
  }

  const { attempt, proposal, step } = confirmation;
  const result = transitionLabel(proposal.transition);
  const finished = formatWhen(t, attempt.endedAt ?? attempt.startedAt, i18n.language, {
    timeOnlyToday: true,
  });
  const taskOf = (id: string) => ({
    id,
    title:
      workspace.data?.taskGroups
        .flatMap((group) => group.tasks)
        .find((candidate) => candidate.id === id)?.title ?? '',
  });
  const drafts = (confirmation.confirms.approvesDrafts ?? []).map((id) => ({
    ...taskOf(id),
    note: <DraftDocuments specId={specId} taskId={id} />,
  }));
  const taskDecisions = (confirmation.confirms.taskDecisions ?? []).map(
    ({ taskId: id, status, reason }) => ({
      ...taskOf(id),
      note: `· ${[t(`taskAuthoring.status.${status}`), reason].filter(Boolean).join(': ')}`,
    }),
  );
  // What Confirm applies now: each Task leads to its page, a draft's documents open here to read.
  const decision = (
    <PreviewSection title={t('workflowExecution.sessionNotice.result.decision')}>
      <div className="grid gap-3">
        {resultConfirmation?.onlyReject ? null : (
          <>
            <ConfirmApplies confirmation={confirmation} links={links} />
            <DecidedTasks
              title={t('workflowExecution.confirmation.draftsToApprove')}
              specId={specId}
              tasks={drafts}
            />
            <DecidedTasks
              title={t('workflowExecution.confirmation.decisionsToRecord')}
              specId={specId}
              tasks={taskDecisions}
            />
          </>
        )}
        <InlineNote tone="info" icon="undo" data-result-reject-leads="">
          {t(
            (confirmation.confirms.approvesDrafts ?? []).length > 0
              ? 'workflowExecution.sessionNotice.result.rejectLeadsDrafts'
              : 'workflowExecution.sessionNotice.result.rejectLeads',
            { step: step.title || step.id },
          )}
        </InlineNote>
        {confirmation.notDelivered?.length ? (
          <NotDeliveredMessages
            messages={confirmation.notDelivered}
            {...(resultConfirmation?.rejectWith
              ? {
                  onSendBack: () =>
                    resultConfirmation.rejectWith?.(confirmation.notDelivered!.join('\n\n')),
                }
              : {})}
          />
        ) : null}
        {resultConfirmation?.confirmRefused ? (
          <InlineNote tone="attention">{resultConfirmation.confirmRefused}</InlineNote>
        ) : null}
        {resultConfirmation?.failed ? (
          <WorkflowRefusalAlert specId={specId} error={resultConfirmation.failed} />
        ) : null}
      </div>
    </PreviewSection>
  );

  return (
    <AppContent className="flex min-h-full w-full flex-1 flex-col" data-result-preview="">
      {resultConfirmation?.dialog}
      <ScrollArea
        className="min-h-0 w-full flex-1"
        contentClassName="grid gap-5 px-4 pt-4 pb-6"
        scrollMemoryId="result"
      >
        <div className="grid gap-1">
          <Typography
            as="h2"
            variant="title-sm"
            className={headingClass}
            id={headingId}
            tabIndex={-1}
          >
            {step.title || step.id}
          </Typography>
          <Typography as="p" variant="body-sm" className={quiet}>
            {confirmation.answer && resultConfirmation?.line ? (
              <>
                {resultConfirmation.decideAgain ? (
                  <span className="text-status-attention">{resultConfirmation.status}</span>
                ) : (
                  resultConfirmation.status
                )}{' '}
                · {resultConfirmation.line}
              </>
            ) : (
              t('workflowExecution.sessionNotice.result.proposalSubtitle')
            )}
          </Typography>
        </div>
        {resultConfirmation?.savedFeedback ? (
          <PreviewSection title={t('workflowExecution.answer.yourFeedback')}>
            <Typography
              as="p"
              variant="body-sm"
              className="whitespace-pre-wrap text-content-primary [overflow-wrap:anywhere]"
            >
              {resultConfirmation.savedFeedback}
            </Typography>
          </PreviewSection>
        ) : null}
        {/* The owner came back to decide: what they decide on leads. */}
        {resultConfirmation?.decideAgain ? decision : null}
        <LastHandoff
          heading={t('workflowExecution.confirmation.resultHeading')}
          outcome={result}
          lines={[
            attempt.actor.class === 'agent' ? actorLabel(t, attempt.actor, {}, titles) : '',
            finished,
          ].filter(Boolean)}
          {...(commit ? { commit } : {})}
          {...(changes
            ? {
                onViewChanges: {
                  sha: changes.source.sha,
                  open: () =>
                    void (supportsSplit
                      ? navigation.openTab(changesStack, changes)
                      : stack.navTo(changesStack, changes)),
                },
              }
            : {})}
          tone={resultConfirmation?.saved ? 'answered' : 'waiting'}
        />
        {proposal.feedback?.trim() ? (
          <PreviewSection title={t('workflowExecution.confirmation.summary')}>
            <Typography
              as="p"
              variant="body-sm"
              className="whitespace-pre-wrap break-words text-content-primary"
            >
              {proposal.feedback.trim()}
            </Typography>
          </PreviewSection>
        ) : null}
        <ResultArtifactsList
          artifacts={proposal.artifacts}
          openDocumentFor={
            links.document
              ? (path) => (documentOf(path) ? () => links.document?.(path) : undefined)
              : undefined
          }
        />
        {resultConfirmation?.saved ? (
          resultConfirmation.failed ? (
            <WorkflowRefusalAlert specId={specId} error={resultConfirmation.failed} />
          ) : null
        ) : resultConfirmation?.decideAgain ? null : (
          decision
        )}
        {openSubject}
      </ScrollArea>
      {resultConfirmation?.actions ? (
        <ResultActions>{resultConfirmation.actions}</ResultActions>
      ) : null}
    </AppContent>
  );
}

/**
 * The agent's result to confirm: a tab of the existing Secondary from the split width (one per
 * subject and attempt), or a pushed screen over the current view. Uses the shared projection cache
 * and `useResultConfirmation`.
 */
export const resultPreviewStack = defineSecondaryStack<
  ResultPreviewRoot,
  ResultPreviewData,
  { result: Record<string, never> }
>({
  id: 'session-result',
  initial: 'result',
  instanceId: (root) =>
    `${root.specId}:${root.taskId ?? 'spec'}:${root.stepId ?? 'current'}:${root.attempt ?? 'latest'}`,
  tabLabel: () => translateNow('workflowExecution.sessionNotice.result.title'),
  useData: (root) => {
    const read = useSubjectProjection(root.specId, root.taskId, root.collection === 'current');
    // A saved answer is applied by itself once the agent in the checkout ended.
    usePolling(read.data?.actions.withdrawAnswer !== undefined, () => read.refetch());
    if (read.data) {
      return { status: 'ready', data: { root, projection: read.data } };
    }

    return read.isError
      ? { status: 'error', retry: () => void read.refetch() }
      : { status: 'loading' };
  },
  screens: {
    result: {
      get title() {
        return translateNow('workflowExecution.sessionNotice.result.title');
      },
      component: ResultScreen,
    },
  },
});
