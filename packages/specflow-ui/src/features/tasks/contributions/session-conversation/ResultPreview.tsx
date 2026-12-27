import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AppContent,
  InlineNote,
  ScrollArea,
  Typography,
  defineSecondaryStack,
  useSecondaryNavigation,
  useSecondaryStack,
  useWorkspaceCapabilities,
} from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { TextAction } from '../../../../shared/actions';
import { translateNow } from '../../../../i18n/message';
import type { WorkflowSubjectRef } from '../../execution/api';
import { feedbackStack } from '../../execution/feedback/feedbackStack';
import { LastHandoff } from '../../execution/progress/LastHandoff';
import { handoffCommitOf } from '../../execution/progress/handoffView';
import { changesStack } from '../../../git';
import { actorLabel, formatWhen, transitionLabel } from '../../execution/presentation';
import { useAgentTitles } from '../../execution/agent/modelTitles';
import { useConfirmationAttemptCommit } from '../../execution/agent/useAttemptCommit';
import { ConfirmApplies, NotDeliveredMessages } from '../../execution/agent/ConfirmationParts';
import { PathLine } from '../../execution/agent/AttemptChanges';
import type { NowLinks } from '../../execution/StartBlockerLines';
import { useSpecificationTask } from '../../useSpecificationTask';
import { documentReadingStack, taskDocumentScope } from '../../../documents';
import {
  openSubjectLabel,
  useOpenTasks,
  useShowStep,
  useSubjectProjection,
} from './sessionStepState';

/**
 * The agent's result the Session's notice offers to confirm, opened from its name: the attempt it
 * was then, never another one (a preview whose result no longer waits says so instead).
 */
export interface ResultPreviewRoot {
  readonly sessionId: string;
  readonly specId: string;
  readonly taskId?: string | undefined;
  readonly collection: 'current' | 'archive';
  /** The step and attempt whose result waits for the owner. */
  readonly stepId: string;
  readonly attempt: number;
  /** The result's name as the notice showed it: the preview's title once it no longer waits. */
  readonly result: string;
}

interface ResultPreviewData {
  readonly root: ResultPreviewRoot;
  readonly projection: WorkflowActionProjection;
}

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

type Confirmation = Extract<
  WorkflowActionProjection['position'],
  { kind: 'awaiting-confirmation' }
>;

/** The result still waits for the owner: the attempt the preview was opened for. */
function waitingConfirmation(
  projection: WorkflowActionProjection,
  root: ResultPreviewRoot,
): Confirmation | undefined {
  const { position } = projection;

  return position.kind === 'awaiting-confirmation' &&
    position.step.id === root.stepId &&
    position.attempt.number === root.attempt
    ? position
    : undefined;
}

/**
 * What the owner reads before Confirm or Reject in the Session's notice (workflow-execution.md
 * "Continue from the agent's Session"), with the Now block's own parts: the agent's result with its
 * feedback and commit, the files it hands over, where Confirm leads and where Reject leads. The
 * decision itself stays the notice's (and the Now block's).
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
  const committed = handoffCommitOf(t, useConfirmationAttemptCommit(subject, projection));
  const commit = committed?.line;
  const changes = committed?.changes;
  const showStep = useShowStep(specId, taskId, collection);
  const openTasks = useOpenTasks(specId, collection);
  const task = useSpecificationTask(specId, taskId ?? '', undefined, taskId !== undefined);
  const confirmation = waitingConfirmation(projection, root);
  // The Now block's own links: a Task's registered documents open (its other files and a
  // Specification's do not, as in its Now), a Specification's drafts are on its Tasks page.
  const documentOf = (path: string) =>
    task.data?.resource.documents.find((item) => path.endsWith(`/${item.path}`));
  const links: NowLinks =
    taskId === undefined
      ? { tasks: openTasks }
      : {
          document: (path) => {
            const document = documentOf(path);
            if (document) {
              void stack.navTo(documentReadingStack, {
                scope: taskDocumentScope(specId, taskId),
                documentId: document.id,
                name: document.path.split('/').at(-1) ?? document.id,
              });
            }

            return document !== undefined;
          },
        };
  const quiet = 'text-content-secondary';
  const openSubject = (
    <TextAction className="w-fit text-body-sm" onClick={showStep}>
      {openSubjectLabel(t, taskId)}
    </TextAction>
  );

  if (!confirmation) {
    return (
      <AppContent className="h-full w-full" data-result-preview="">
        <ScrollArea
          className="min-h-0 w-full flex-1"
          contentClassName="grid gap-5 px-4 pt-4 pb-6"
          scrollMemoryId="result"
        >
          <Typography
            as="h2"
            variant="title-sm"
            className="text-content-primary [overflow-wrap:anywhere]"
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

  return (
    <AppContent className="h-full w-full" data-result-preview="">
      <ScrollArea
        className="min-h-0 w-full flex-1"
        contentClassName="grid gap-5 px-4 pt-4 pb-6"
        scrollMemoryId="result"
      >
        {/* The step is the title: the result itself is the hand-off's row below, said once. */}
        <div className="grid gap-1">
          <Typography
            as="h2"
            variant="title-sm"
            className="text-content-primary [overflow-wrap:anywhere]"
          >
            {step.title || step.id}
          </Typography>
          <Typography as="p" variant="body-sm" className={quiet}>
            {t('workflowExecution.sessionNotice.next.agentFinished')}
          </Typography>
        </div>
        <LastHandoff
          heading={t('workflowExecution.confirmation.resultHeading')}
          outcome={result}
          lines={[
            attempt.actor.class === 'agent' ? actorLabel(t, attempt.actor, {}, titles) : '',
            finished,
          ].filter(Boolean)}
          {...(proposal.feedback?.trim()
            ? {
                onOpenFeedback: () =>
                  void stack.navTo(feedbackStack, {
                    specId,
                    ...(taskId !== undefined ? { taskId } : {}),
                    ref: { step: step.id, attempt: attempt.number },
                  }),
              }
            : {})}
          {...(commit ? { commit } : {})}
          {...(changes
            ? {
                // The commit's own tab beside this one; pushed here without a split.
                onViewChanges: {
                  sha: changes.source.sha,
                  open: () =>
                    void (supportsSplit
                      ? navigation.openTab(changesStack, changes)
                      : stack.navTo(changesStack, changes)),
                },
              }
            : {})}
          tone="waiting"
        />
        {proposal.artifacts.length > 0 ? (
          <PreviewSection title={t('workflowExecution.sessionNotice.result.artifacts')}>
            {/* As the history's changed files: a registered document opens, other files do not. */}
            <ul className="grid text-body-sm">
              {proposal.artifacts.map((path) => (
                <PathLine
                  key={path}
                  path={path}
                  directory={undefined}
                  onOpen={
                    links.document && documentOf(path) ? () => links.document?.(path) : undefined
                  }
                />
              ))}
            </ul>
          </PreviewSection>
        ) : null}
        <PreviewSection title={t('workflowExecution.sessionNotice.result.decision')}>
          <div className="grid gap-2">
            <ConfirmApplies confirmation={confirmation} links={links} />
            <InlineNote tone="info" icon="undo" data-result-reject-leads="">
              {t(
                (confirmation.confirms.approvesDrafts ?? []).length > 0
                  ? 'workflowExecution.sessionNotice.result.rejectLeadsDrafts'
                  : 'workflowExecution.sessionNotice.result.rejectLeads',
                { step: step.title || step.id },
              )}
            </InlineNote>
            {confirmation.notDelivered?.length ? (
              <NotDeliveredMessages messages={confirmation.notDelivered} />
            ) : null}
          </div>
        </PreviewSection>
        {openSubject}
      </ScrollArea>
    </AppContent>
  );
}

/**
 * The agent's result to confirm: a tab of the existing Secondary from the split width (one per
 * Session and attempt: opening it again shows the same tab), a screen over the Session below it,
 * as the next step's preview. It reads nothing of its own: the Session's notice under it reads the
 * same projection again, and the preview shows it from the shared cache.
 */
export const resultPreviewStack = defineSecondaryStack<
  ResultPreviewRoot,
  ResultPreviewData,
  { result: Record<string, never> }
>({
  id: 'session-result',
  initial: 'result',
  instanceId: (root) => `${root.sessionId}:${root.stepId}:${root.attempt}`,
  tabLabel: () => translateNow('workflowExecution.sessionNotice.result.title'),
  useData: (root) => {
    const read = useSubjectProjection(root.specId, root.taskId, root.collection === 'current');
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
