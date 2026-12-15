import { useId, useRef, type Ref, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { InlineNote, Typography, cn } from '@nevo/ui';
import type { ArchetypeFirstStep } from '@nevo/specflow-contracts/documents';
import { TextAction } from '../../../../shared/actions/TextAction';
import { workModeFor } from '@nevo/specflow-contracts/sessions';
import { AgentAvailabilityNote, agentCanStart } from '../../../sessions';
import {
  AgentBlocker,
  AgentSession,
  type AgentCatalogue,
  type FreshChoice,
  type UnavailableAgent,
} from '../../../tasks';
import { createControlWidth } from '../createFormLayout';

/** Independent agent configuration; the archetype owns first-step consequences. */
export function CreateAgentStepSection({
  firstStep,
  agents,
  refreshing,
  onRefresh,
  choice,
  onChoice,
  providersRef,
  modelTriggerRef,
  effortTriggerRef,
  blocker,
  blockerCheckFailed = false,
  checkingBlocker = false,
  onCheckBlocker,
}: {
  /** The selected archetype's first step; undefined when it starts no workflow. */
  firstStep: ArchetypeFirstStep | undefined;
  agents: AgentCatalogue;
  refreshing: boolean;
  onRefresh: () => void;
  choice: FreshChoice;
  onChoice: (choice: FreshChoice) => void;
  /** The agent tiles, so a blocked Create can lead to them. */
  providersRef?: RefObject<HTMLDivElement | null>;
  modelTriggerRef?: Ref<HTMLButtonElement>;
  effortTriggerRef?: Ref<HTMLButtonElement>;
  /**
   * Why no agent can start in this project now (the project's limit of agents at once), explained
   * as Run with agent explains it, with Check again; absent when nothing project-wide blocks it.
   */
  blocker?: UnavailableAgent | undefined;
  /** The project's limit could not be checked: said, without blocking (the start checks it). */
  blockerCheckFailed?: boolean;
  checkingBlocker?: boolean;
  onCheckBlocker?: () => void;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const noteId = useId();
  const fallback = useRef<HTMLDivElement>(null);
  const ready = agents.status === 'ready' ? agents : undefined;
  // The chosen agent can start: the others' state is in their tiles, not a warning under them.
  const chosenCanStart = ready ? agentCanStart(ready.catalogue, choice.providerId) : false;
  // The mode the Runtime starts the agent's Session in (the same rule), said as Run with agent says it.
  const workMode = ready
    ? workModeFor(
        ready.providers.find((provider) => provider.providerId === choice.providerId),
        choice.modelId,
      )?.title
    : undefined;

  return (
    // The agent tiles take the form's full width (owner, #261); the intro keeps its measure.
    <section className="grid w-full gap-4" aria-labelledby={headingId}>
      <div className={cn('grid gap-1', createControlWidth)}>
        <Typography as="h2" id={headingId} variant="title-md">
          {t('create.agentStep.title')}
        </Typography>
      </div>
      <div ref={fallback} className="grid gap-3">
        <div ref={providersRef} className="min-w-0">
          {agents.status === 'error' ? (
            <div role="status" className="grid gap-1">
              <Typography as="p" variant="body-sm" className="text-content-secondary">
                {t('create.start.agentUnavailable.failed')}
              </Typography>
              <p className="m-0 text-body-sm">
                <TextAction disabled={refreshing} onClick={onRefresh}>
                  {t('sessionStart.diagnostics.checkAgain')}
                </TextAction>
              </p>
            </div>
          ) : (
            <AgentSession
              mode="fresh"
              role={t('workflowExecution.agent.roleFallback')}
              launch={undefined}
              catalogue={agents}
              choice={choice}
              preselected={false}
              workMode={chosenCanStart ? workMode : undefined}
              onChoice={onChoice}
              modelTriggerRef={modelTriggerRef}
              effortTriggerRef={effortTriggerRef}
            />
          )}
        </div>
        {ready && !chosenCanStart && (
          <AgentAvailabilityNote
            id={noteId}
            catalogue={ready.catalogue}
            refreshing={refreshing}
            onRefresh={onRefresh}
            focusFallback={() => fallback.current}
          />
        )}
        {blockerCheckFailed && (
          <InlineNote tone="info" role="status">
            {t('create.agentStep.admissionFailed')}{' '}
            <TextAction disabled={checkingBlocker} onClick={onCheckBlocker}>
              {t('sessionStart.diagnostics.checkAgain')}
            </TextAction>
          </InlineNote>
        )}
        {blocker && firstStep && (
          <AgentBlocker
            option={blocker}
            step={firstStep.title}
            role={undefined}
            checking={checkingBlocker}
            onCheckAgain={onCheckBlocker}
          />
        )}
      </div>
    </section>
  );
}
