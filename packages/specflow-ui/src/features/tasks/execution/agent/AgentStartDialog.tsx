import { useEffect, useId, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineNote,
  SegmentedControl,
  Typography,
} from '@nevo/ui';
import type {
  AgentOption,
  SessionOptions,
  SessionReuseOption,
  SessionSelection,
} from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../../app/useAppServices';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import {
  agentCanStart,
  restoreProviderDraft,
  startCatalogueFromProviders,
  useProviderDrafts,
} from '../../../sessions';
import { focusInitial } from '../focusInitial';
import type { WorkflowSubjectRef } from '../api';
import { WorkflowRefusalAlert } from '../WorkflowRefusalAlert';
import { AgentBlocker } from './AgentBlocker';
import {
  AgentSession,
  ContinuedSession,
  type AgentCatalogue,
  type FreshChoice,
  type SessionMode,
} from './AgentSession';
import { initialSelection, reuseName, sameSelection, shownReuse } from './sessionChoice';
import { NO_AGENT_REASONS, archetypeTitle, optionOfRefusal } from './agentOption';
import { useAgentStart, type AgentStartOutcome } from './useAgentStart';
import type { StartedSessionIntent } from './startedSessionIntent';
import { agentStartProgressLabel, agentStartProgressSteps } from './agentStartProgress';
import { OperationProgress } from '../../../../shared/operations/progress/OperationProgress';
import { useOperationProgress } from '../../../../shared/operations/progress/useOperationProgress';
import { carriedEffort } from './carriedEffort';
import { providerChecking } from './agentAttempt';
import { usePolling } from './usePolling';
import { productIcons } from '../../../../shared/product-icons';

const CODE = <span className="font-mono whitespace-nowrap text-content-primary" />;

export interface AgentStartDialogProps {
  readonly subject: WorkflowSubjectRef;
  /** The step the owner was shown (the projection's `next`). */
  readonly step: { readonly id: string; readonly title: string };
  /** The agent role the projection names, when it does (an unavailable option may not). */
  readonly archetype?: string | undefined;
  /**
   * Hand to agent (`actions.handToAgent`): the owner's attempt that ends; the agent goes on with
   * the step in the next attempt. Absent: Run with agent starts a new attempt of the ready step.
   */
  readonly handOver?: { readonly attempt: number } | undefined;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /**
   * The agent a new Session starts with before the owner picks another (Create's chosen agent when
   * its first-step start was refused); absent: the agent role's settings.
   */
  readonly initialChoice?: FreshChoice | undefined;
  /**
   * The screen's intent to follow the start (open its Session): settled when the start answers,
   * even if this dialog is gone by then; closing the dialog while the start is sent withdraws it.
   */
  readonly intent?: StartedSessionIntent<AgentStartOutcome> | undefined;
  /**
   * The Session choice the action that opened the dialog stands for ("Continue here", "New
   * session"); absent: the workflow's preferred one (ADR 0030).
   */
  readonly initialSession?: SessionSelection | undefined;
  /**
   * The Sessions to continue as the place that opened the dialog showed them (the projection): what
   * a chosen Session looked like, kept when the check no longer lists it.
   */
  readonly knownReuse?: readonly SessionReuseOption[] | undefined;
  /** The Session the owner opened the dialog from: the one "Continue here" names. */
  readonly viewedSessionId?: string | undefined;
}

/** A new Session's agent: chosen, or none yet (the role's settings name none and nothing runs). */
function sessionModeOf(option: AgentOption): SessionMode {
  return option.kind === 'unavailable' &&
    (NO_AGENT_REASONS as readonly string[]).includes(option.reason) &&
    !option.launch
    ? 'not-chosen'
    : 'fresh';
}

function reuseSelectionOf(entry: SessionReuseOption): SessionSelection {
  return { kind: 'reuse', sessionId: entry.sessionId };
}

/**
 * The Sessions the dialog offers to continue: the shown ones, and the selected one (the owner's
 * choice, or the only one left when nothing else can start). A chosen
 * Session the Runtime no longer lists stays as it was last seen, unavailable: an explicit
 * choice is never replaced by another one on its own.
 */
function offeredReuse(
  options: SessionOptions,
  picked: SessionSelection | undefined,
  /** The last entry seen for the picked Session (its real agent and origin). */
  last: SessionReuseOption | undefined,
): readonly SessionReuseOption[] {
  const shown = shownReuse(options);
  const offered = options.reuse.filter(
    (entry) =>
      shown.includes(entry) || (picked?.kind === 'reuse' && picked.sessionId === entry.sessionId),
  );
  if (
    picked?.kind !== 'reuse' ||
    last === undefined ||
    offered.some((entry) => entry.sessionId === picked.sessionId)
  ) {
    return offered;
  }

  // As it was last seen, now unavailable: shown as chosen, with why, never startable.
  const { reason: _reason, detail: _detail, ...seen } = last;

  return [...offered, { ...seen, available: false }];
}

/**
 * Run with agent (or Hand to agent, from the owner's own attempt): what happens, what blocks the start (read from the Runtime when the dialog opens,
 * before anything is sent), the Session the attempt runs in and the commit disclosure. The footer is
 * Cancel and the one primary action, disabled while anything blocks; Check again is inside the
 * blocker's alert. A refusal of the start that names the agent (or the dirty checkout) shows the same
 * blocker; any other refusal is explained by its code.
 */
export function AgentStartDialog({
  subject,
  step,
  archetype,
  handOver,
  open,
  onOpenChange,
  initialChoice,
  intent,
  initialSession,
  knownReuse,
  viewedSessionId,
}: AgentStartDialogProps) {
  const { t } = useTranslation();
  const { managedSessionsApi, specificationApi, operationsApi } = useAppServices();
  const { check, start, progressUrl } = useAgentStart(subject, step.id, open, handOver, intent);
  // What the start is doing while it runs: the Runtime's stages, not a bare "Starting…".
  const startProgress = useOperationProgress({
    api: operationsApi,
    streamUrl: progressUrl,
    enabled: start.isPending,
  });
  const startStages = start.isPending ? agentStartProgressSteps(startProgress.steps) : [];
  const workspace = useSpecificationWorkspace(subject.specId, specificationApi).data;
  // A Task is named by its title, as everywhere else (dogfood 4b: the dialog named its key).
  const task =
    subject.taskId === undefined
      ? undefined
      : (workspace?.taskGroups
          .flatMap((group) => group.tasks)
          .find((candidate) => candidate.id === subject.taskId)?.title ?? subject.taskId);
  // Literal keys (not a prefix) so the catalogue check sees every key the dialog uses.
  const copy = handOver
    ? {
        title: t('workflowExecution.agent.hand.title', { step: step.title || step.id }),
        description:
          subject.taskId === undefined
            ? t('workflowExecution.agent.hand.descriptionSpecification', {
                attempt: handOver.attempt,
              })
            : t('workflowExecution.agent.hand.descriptionTask', {
                task,
                attempt: handOver.attempt,
              }),
        submit: t('workflowExecution.agent.hand.submit'),
        submitting: t('workflowExecution.agent.hand.submitting'),
      }
    : {
        title: t('workflowExecution.agent.title', { step: step.title || step.id }),
        description:
          subject.taskId === undefined
            ? t('workflowExecution.agent.descriptionSpecification')
            : t('workflowExecution.agent.descriptionTask', { task }),
        submit: t('workflowExecution.agent.submit'),
        submitting: t('workflowExecution.agent.submitting'),
      };
  const [chosen, setChosen] = useState<FreshChoice | undefined>(initialChoice);

  const refusedOption = start.isError ? optionOfRefusal(start.error) : undefined;
  const option: AgentOption | undefined = refusedOption ?? check.data?.agent;
  const launch = option?.launch;
  const archetypeName = archetypeTitle(launch?.archetype ?? archetype ?? '');
  // The Runtime names no role when it knows no agent for the step: the copy then says "an agent".
  const roleName = archetypeName
    ? t('workflowExecution.agent.role', { name: archetypeName })
    : undefined;
  const mode = option ? sessionModeOf(option) : 'fresh';
  // Where the attempt works (ADR 0030): an explicit choice (the action that opened the dialog, or
  // the owner's pick) stays chosen whatever the Runtime says later, with why it cannot start; only a
  // dialog opened without one (the Now block) starts from the workflow's preference. A Continue of
  // the active attempt has no choice (its own Session).
  const [pickedSession, setPickedSession] = useState<SessionSelection | undefined>(initialSession);
  const sessionLabelId = useId();
  const sessionOptions = option?.session;
  // Each Session to continue as last seen (the opener's, then every check's): a chosen one the
  // Runtime stops listing keeps its own agent and title, never the new Session's.
  const seenReuse = useRef(
    new Map<string, SessionReuseOption>(knownReuse?.map((entry) => [entry.sessionId, entry])),
  );
  useEffect(() => {
    for (const entry of sessionOptions?.reuse ?? []) {
      seenReuse.current.set(entry.sessionId, entry);
    }
  }, [sessionOptions]);
  const selection: SessionSelection | undefined = sessionOptions
    ? (pickedSession ?? initialSelection(sessionOptions))
    : undefined;
  // The shown Sessions, and the selected one: the owner's explicit choice, or the only choice left
  // when nothing else can start (said as blocked, with its reason).
  const reuseChoices = sessionOptions
    ? offeredReuse(
        sessionOptions,
        selection,
        selection?.kind === 'reuse'
          ? (sessionOptions.reuse.find((entry) => entry.sessionId === selection.sessionId) ??
              seenReuse.current.get(selection.sessionId))
          : undefined,
      )
    : [];
  const continued =
    selection?.kind === 'reuse'
      ? reuseChoices.find((entry) => entry.sessionId === selection.sessionId)
      : undefined;
  // A chosen Session the dialog never saw (no agent, no title to show): still chosen, never a new
  // Session's layout or start in its place.
  const keptUnseen = selection?.kind === 'reuse' && continued === undefined;
  const fresh = mode === 'fresh' && continued === undefined && !keptUnseen;

  const providers = useQuery({
    queryKey: ['workflow', 'agent-providers', subject.specId],
    queryFn: ({ signal }) => managedSessionsApi.providers({ specId: subject.specId }, signal),
    enabled: open && launch !== undefined,
    retry: false,
  });
  const catalogue: AgentCatalogue = providers.data
    ? {
        status: 'ready',
        catalogue: startCatalogueFromProviders(providers.data.items),
        providers: providers.data.items,
        limits: {
          queryKey: [{ specId: subject.specId }],
          read: (signal) => managedSessionsApi.providerLimits({ specId: subject.specId }, signal),
        },
      }
    : providers.isError
      ? { status: 'error' }
      : { status: 'loading' };
  // The effort the owner last ran this work with on the same model (Create's choice included) is
  // carried into this start; else the agent settings' effort.
  const carried =
    launch && catalogue.status === 'ready'
      ? carriedEffort(
          workspace?.sessions,
          subject,
          { providerId: launch.provider, modelId: launch.model },
          catalogue.providers
            .find((provider) => provider.providerId === launch.provider)
            ?.models.find((model) => model.modelId === launch.model)?.efforts,
        )
      : undefined;
  const launchEffort = carried ?? launch?.effort;
  const choice: FreshChoice =
    chosen ??
    (launch
      ? {
          providerId: launch.provider,
          modelId: launch.model,
          ...(launchEffort ? { effort: launchEffort } : {}),
        }
      : { providerId: '', modelId: '' });
  const providerDrafts = useProviderDrafts<FreshChoice>((remembered) =>
    catalogue.status === 'ready'
      ? restoreProviderDraft(
          remembered,
          catalogue.catalogue.providers.find((item) => item.id === remembered.providerId),
          undefined,
        )
      : remembered,
  );
  const chosenReady =
    catalogue.status !== 'ready' || agentCanStart(catalogue.catalogue, choice.providerId);
  // A new Session's model the chosen provider does not offer (the role's settings name an id the
  // catalogue does not list, or the check says a model must be chosen) is not assigned: the picker
  // asks for one of the provider's models and Start waits for it. The unknown id is never shown
  // (owner, 2026-11-25).
  const chosenProvider =
    catalogue.status === 'ready'
      ? catalogue.providers.find((provider) => provider.providerId === choice.providerId)
      : undefined;
  // What the role's settings leave for the owner to choose (#317). Independent of whether the start
  // can run now: a blocker (a busy checkout, the agent limit) keeps these, so the dialog never says
  // the agent was preselected from settings that name none.
  const modelRequired = chosen === undefined && option?.modelRequired === true;
  // The agent settings name no agent for the role: nothing is preselected and the owner picks the
  // agent (and its model) for this start; Start waits for it.
  const agentUnassigned = chosen === undefined && option?.providerRequired === true;
  const modelUnassigned =
    fresh &&
    (chosenProvider === undefined
      ? // The catalogue is loading or could not be read: a model the settings do not name cannot
        // be chosen yet, so Start waits (the Runtime would refuse it anyway).
        modelRequired
      : // A provider that lists no models runs its own default: nothing to choose.
        chosenProvider.models.length > 0 &&
        (modelRequired ||
          !chosenProvider.models.some((model) => model.modelId === choice.modelId)));
  // No model yet, but the agent settings' effort stays the suggestion for the one the owner picks.
  const pickerChoice: FreshChoice = modelUnassigned
    ? {
        providerId: choice.providerId,
        modelId: '',
        ...(choice.effort ? { effort: choice.effort } : {}),
      }
    : choice;
  const choose = (next: FreshChoice) => {
    // A refusal was for the earlier choice: another one is checked again by its own start.
    start.reset();
    setChosen(providerDrafts.select(pickerChoice, next));
  };

  // The Session the owner chose cannot be continued now (said in the Session section, with why):
  // never another Session in its place. A refused start for it says the same.
  const continuedRefused =
    continued !== undefined &&
    (!continued.available ||
      (option?.kind === 'unavailable' && option.reason === 'session-unavailable'));
  // A provider that is not ready only blocks the agent the workflow
  // preselected: for a new Session the owner may pick a ready one (D18), and the start checks it
  // again. A continued Session has no picker.
  const pickable =
    option?.kind === 'unavailable' &&
    option.reason === 'provider-not-ready' &&
    fresh &&
    launch !== undefined &&
    catalogue.status === 'ready';
  // A refused start is always said, even when the owner could pick another agent (dogfood #189: a
  // refusal of the preselected model left the dialog silent). A model that is not offered is the
  // picker's empty choice, not a blocker.
  const blocked =
    option?.kind === 'unavailable' &&
    !(option.reason === 'session-unavailable' && continued !== undefined) &&
    (refusedOption !== undefined || !(pickable && chosenReady));
  const canStart =
    !start.isPending &&
    refusedOption === undefined &&
    !keptUnseen &&
    (continued !== undefined
      ? option?.kind === 'available' && !continuedRefused
      : !modelUnassigned &&
        !agentUnassigned &&
        ((option?.kind === 'available' && chosenReady) || (pickable && chosenReady)));
  const otherRefusal = start.isError && !refusedOption;
  // The Runtime names the work mode for the launch it resolved; another choice may run in another
  // mode, so it is shown only for that one. A continued Session keeps its own mode.
  const sameAsLaunch =
    !modelUnassigned && choice.providerId === launch?.provider && choice.modelId === launch.model;
  const workModeTitle = option?.kind === 'available' ? option.workMode?.title : undefined;
  const sessionTitleOf = (sessionId: string) =>
    workspace?.sessions.find((session) => session.id === sessionId)?.title;
  // Literal keys, so the catalogue check sees each of them.
  const reuseLabel = (entry: SessionReuseOption) =>
    sessionOptions
      ? {
          here: t('workflowExecution.agent.session.option.here'),
          latest: t('workflowExecution.agent.session.option.latest'),
          earlier: t('workflowExecution.agent.session.option.earlier'),
        }[reuseName(sessionOptions, entry, viewedSessionId)]
      : '';
  const role = roleName ?? t('workflowExecution.agent.roleFallback');
  // The role as the definitions name it ("Reviewer"), in the reasons that are about its settings.
  const settingsRole = archetypeName || role;
  const unavailableWhy = (entry: SessionReuseOption): string =>
    sessionOptions?.reuse.some((listed) => listed.sessionId === entry.sessionId) === false
      ? t('workflowExecution.agent.session.unavailable.notOffered')
      : {
          'session-policy': t('workflowExecution.agent.session.unavailable.sessionPolicy', {
            role: settingsRole,
          }),
          'provider-not-allowed': t(
            'workflowExecution.agent.session.unavailable.providerNotAllowed',
            {
              role: settingsRole,
            },
          ),
          'session-missing': t('workflowExecution.agent.session.gone'),
          'session-busy': t('workflowExecution.agent.session.unavailable.sessionBusy'),
          'provider-not-ready': t('workflowExecution.agent.session.unavailable.providerNotReady'),
        }[entry.reason ?? 'session-missing'];
  const unavailableText = (entry: SessionReuseOption): string | undefined => {
    if (entry.available) {
      return undefined;
    }

    const why = unavailableWhy(entry);

    return sessionOptions?.canStartFresh
      ? `${why} ${t('workflowExecution.agent.session.unavailable.freshInstead')}`
      : why;
  };

  const pickSession = (next: string) => {
    const picked: SessionSelection =
      next === 'fresh' ? { kind: 'fresh' } : { kind: 'reuse', sessionId: next };
    // A refusal was for the earlier choice; the other one is checked again as the dialog opened.
    if (start.isError) {
      start.reset();
      void check.refetch();
    }

    setPickedSession(picked);
  };

  const branch = workspace?.repoContext?.branch;

  const blockerRef = useRef<HTMLDivElement>(null);
  // A refused start leaves focus on the button that was disabled by it; the alert takes it.
  useEffect(() => {
    if (start.isError) {
      const target = blockerRef.current?.querySelector<HTMLElement>('button') ?? blockerRef.current;
      target?.focus();
    }
  }, [start.isError, start.error]);

  const checkAgain = () => {
    start.reset();
    void check.refetch();
  };

  // A start refused only because the Runtime was still checking the provider passes by itself: the
  // dialog checks again, and the refusal gives way once a check no longer says it is checking.
  usePolling(providerChecking(refusedOption), async () => {
    const read = await check.refetch();
    if (read.data && !providerChecking(read.data.agent)) {
      start.reset();
    }
  });

  // The owner closing the dialog (Cancel, Esc, outside): a start still being sent is not followed.
  const close = (next: boolean) => {
    if (!next) {
      intent?.cancel();
    }

    onOpenChange(next);
  };

  const submit = () => {
    const session = selection ? { session: selection } : {};
    start.mutate(
      fresh && catalogue.status === 'ready'
        ? {
            ...session,
            provider: choice.providerId,
            model: choice.modelId,
            ...(choice.effort ? { effort: choice.effort } : {}),
          }
        : session,
      {
        // Following the start is the intent's (settled by the start itself); this only closes.
        onSuccess: () => onOpenChange(false),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        closeLabel={t('common.close')}
        onOpenAutoFocus={focusInitial}
        stabilizeSize={
          Boolean(option) && !check.isPending && (!fresh || catalogue.status === 'ready')
        }
        sizeRevision={`${selection?.kind}:${selection?.kind === 'reuse' ? selection.sessionId : ''}:${choice.providerId}`}
      >
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div
            className="grid content-start gap-6"
            data-start-scroll-content=""
            aria-busy={check.isPending}
          >
            {check.isPending ? (
              <p role="status" className="text-body-sm text-content-secondary">
                {t('workflowExecution.agent.checking')}
              </p>
            ) : null}
            {check.isError && !option ? (
              <Alert
                role="alert"
                tone="attention"
                title={t('workflowExecution.agent.checkFailedTitle')}
              >
                <div className="grid gap-2">
                  <p>{t('workflowExecution.agent.checkFailedBody')}</p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      leadingIcon="refresh"
                      onClick={checkAgain}
                      disabled={check.isFetching}
                    >
                      {t('workflowExecution.agent.checkAgain')}
                    </Button>
                  </div>
                </div>
              </Alert>
            ) : null}
            {blocked ? (
              <div ref={blockerRef} tabIndex={-1} className="outline-none">
                <AgentBlocker
                  option={option}
                  specId={subject.specId}
                  step={step.title || step.id}
                  role={roleName}
                  checking={check.isFetching}
                  onCheckAgain={checkAgain}
                  urgent={refusedOption !== undefined}
                />
              </div>
            ) : null}
            {otherRefusal ? <WorkflowRefusalAlert error={start.error} /> : null}
            {startStages.length > 0 ? (
              <OperationProgress steps={startStages} label={agentStartProgressLabel} />
            ) : null}
            {option ? (
              <>
                <InlineNote tone="info" icon={productIcons.commit}>
                  {branch ? (
                    <Trans
                      i18nKey="workflowExecution.agent.commit"
                      values={{ branch }}
                      components={{ code: CODE }}
                    />
                  ) : (
                    t('workflowExecution.agent.commitNoBranch')
                  )}
                </InlineNote>
                <div className="grid min-w-0 gap-3">
                  {sessionOptions && selection && (reuseChoices.length > 0 || keptUnseen) ? (
                    // A new Session or one to continue: the workflow's preferred one is selected
                    // first, the action that opened the dialog may have chosen another.
                    <div className="grid min-w-0 gap-2">
                      <Typography as="p" variant="label-sm" id={sessionLabelId}>
                        {t('workflowExecution.agent.session.label')}
                      </Typography>
                      <SegmentedControl
                        className="w-full max-w-full"
                        aria-labelledby={sessionLabelId}
                        value={selection.kind === 'fresh' ? 'fresh' : selection.sessionId}
                        onValueChange={pickSession}
                      >
                        <SegmentedControl.Item value="fresh">
                          {t('workflowExecution.agent.session.option.fresh')}
                        </SegmentedControl.Item>
                        {reuseChoices.map((entry) => (
                          <SegmentedControl.Item
                            key={entry.sessionId}
                            value={entry.sessionId}
                            // One that cannot be continued now stays in view with why, but is not
                            // a choice (unless it is already the selected one).
                            disabled={
                              !entry.available && !sameSelection(selection, reuseSelectionOf(entry))
                            }
                          >
                            {reuseLabel(entry)}
                          </SegmentedControl.Item>
                        ))}
                        {keptUnseen && selection.kind === 'reuse' ? (
                          <SegmentedControl.Item value={selection.sessionId}>
                            {selection.sessionId === viewedSessionId
                              ? t('workflowExecution.agent.session.option.here')
                              : t('workflowExecution.agent.session.option.earlier')}
                          </SegmentedControl.Item>
                        ) : null}
                      </SegmentedControl>
                      {reuseChoices
                        .filter(
                          (entry) =>
                            !entry.available && !sameSelection(selection, reuseSelectionOf(entry)),
                        )
                        .map((entry) => (
                          <Typography
                            key={entry.sessionId}
                            as="p"
                            variant="body-sm"
                            className="text-content-secondary"
                          >
                            {t('workflowExecution.agent.session.unavailable.segment', {
                              session: reuseLabel(entry),
                              why: unavailableWhy(entry),
                            })}
                          </Typography>
                        ))}
                    </div>
                  ) : null}
                  {keptUnseen ? (
                    <Typography
                      as="p"
                      variant="body-sm"
                      className="text-content-primary"
                      role="status"
                    >
                      {sessionOptions?.canStartFresh
                        ? `${t('workflowExecution.agent.session.unavailable.notOffered')} ${t('workflowExecution.agent.session.unavailable.freshInstead')}`
                        : t('workflowExecution.agent.session.unavailable.notOffered')}
                    </Typography>
                  ) : continued ? (
                    <ContinuedSession
                      option={continued}
                      sessionTitle={sessionTitleOf(continued.sessionId)}
                      catalogue={catalogue}
                      unavailable={
                        continuedRefused
                          ? (unavailableText(continued) ??
                            t('workflowExecution.agent.session.unavailable.sessionBusy'))
                          : undefined
                      }
                      labelled={reuseChoices.length === 0}
                    />
                  ) : (
                    <AgentSession
                      mode={mode}
                      {...(reuseChoices.length > 0
                        ? { heading: t('workflowExecution.agent.session.agentAndModel') }
                        : {})}
                      role={role}
                      launch={launch}
                      catalogue={catalogue}
                      choice={pickerChoice}
                      modelUnassigned={modelUnassigned}
                      agentUnassigned={agentUnassigned}
                      preselected={option.providerRequired !== true}
                      workMode={sameAsLaunch ? workModeTitle : undefined}
                      onChoice={choose}
                    />
                  )}
                </div>
              </>
            ) : null}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button data-initial-focus="" variant="secondary" onClick={() => close(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            // Play: the agent starts (every agent start and resume has it).
            leadingIcon="circle-play"
            onClick={submit}
            disabled={!canStart}
            aria-busy={start.isPending}
          >
            {start.isPending ? copy.submitting : copy.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
