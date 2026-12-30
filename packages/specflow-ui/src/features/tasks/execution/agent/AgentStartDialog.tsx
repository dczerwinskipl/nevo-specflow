import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogDismiss,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineNote,
  SegmentedControl,
  Typography,
} from '@nevo/ui';
import type {
  AgentLaunch,
  AgentOption,
  SessionOptions,
  SessionReuseOption,
  SessionSelection,
} from '@nevo/specflow-contracts/workflow';
import { providerLimitState } from '@nevo/specflow-contracts/sessions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { useAppServices } from '../../../../app/useAppServices';
import { invalidateAfterTaskChange } from '../../authoring/queries';
import { message } from '../../../../i18n/message';
import { notesResolvedBy, useAgentNotes } from '../../../notes/read-model';
import { StartBlockerLines, type NowLinks } from '../StartBlockerLines';
import { useRequestKey } from './useAgentAttemptCommands';
import { interruptCommitOf, type SecureDisposition, type SwitchFrom } from './switchAgent';
import {
  secureRefusalOf,
  SwitchConsequence,
  SwitchDetails,
  SwitchSecureRefusal,
  SwitchState,
} from './SwitchAgentParts';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import {
  agentCanStart,
  limitResetText,
  restoreProviderDraft,
  startCatalogueFromProviders,
  useProviderDrafts,
  providerLimitsSource,
  useProviderLimitsState,
  withStoppedProviders,
  type AgentMark,
} from '../../../sessions';
import { focusInitial } from '../focusInitial';
import type { WorkflowSubjectRef } from '../api';
import type { AnswerSummary } from '../findings/answersModel';
import { GitOperationText } from '../../../git';
import { gitOperationHolding, useCheckoutGitState } from '../../../git/read-model';
import { workflowRefusalOf } from '../refusal';
import { WorkflowRefusalAlert } from '../WorkflowRefusalAlert';
import { AgentBlocker } from './AgentBlocker';
import { CheckAgainButton } from './CheckAgainButton';
import { HoldSessionLine } from './CheckoutHoldNote';
import {
  AgentSession,
  type AgentCatalogue,
  type FreshChoice,
  type SessionMode,
} from '../../../sessions';
import {
  choosable,
  initialReuse,
  initialSelection,
  reuseOf,
  reuseSelection,
  temporarilyUnavailable,
} from './sessionChoice';
import { SessionPicker } from './SessionPicker';
import { useSessionWait } from './useSessionWait';
import { NO_AGENT_REASONS, archetypeTitle, gitOperationOf, optionOfRefusal } from './agentOption';
import { useAgentStart, type AgentStartOutcome } from './useAgentStart';
import type { StartedSessionIntent } from './startedSessionIntent';
import { reuseSessionDisplayTitle } from './executionTarget';
import { agentStartProgressLabel, agentStartProgressSteps } from './agentStartProgress';
import { OperationProgress } from '../../../../shared/operations/progress/OperationProgress';
import { useOperationProgress } from '../../../../shared/operations/progress/useOperationProgress';
import { carriedEffort } from './carriedEffort';
import { StartNote } from './StartNote';
import {
  launchLabel,
  sameDefault,
  startDefaultLabel,
  freshDefaultOf,
  startDefaultOf,
  withDefaultOf,
  type StartDefault,
} from './startDefault';
import { providerChecking } from './agentAttempt';
import { OPERATION_POLL_MS, usePolling } from './usePolling';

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
  readonly handOver?:
    | {
        readonly attempt: number;
        /** The answers to findings the agent gets with it. */
        readonly answers?: AnswerSummary | undefined;
      }
    | undefined;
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
   * The Session the owner chose before the dialog opened (another Session or "New session" in the
   * button's menu): kept as their choice. Absent: the default, which the dialog follows and a start
   * accepts (ADR 0030); a page never passes the default it shows as a choice.
   */
  readonly initialSession?: SessionSelection | undefined;
  /**
   * The step's agent option as the place that opened the dialog showed it (the projection): what a
   * chosen Session looked like, kept when the check no longer lists it, and the Session its main
   * action stood for, so the dialog says when the default is another one by now.
   */
  readonly shown?: AgentOption | undefined;
  /**
   * Switch agent… (ADR 0036): the stopped attempt A that ends `interrupted`, its work committed as
   * work in progress, before the agent picked here starts the step's next attempt in a new Session.
   * The dialog reads the interrupt's check (not the start's) when it opens; the interrupt and the
   * start are two operations, and a start that fails after the interrupt leaves A's work committed.
   */
  readonly switchFrom?: SwitchFrom | undefined;
}

/** A new Session's agent: chosen, or none yet (the role's settings name none and nothing runs). */
function sessionModeOf(option: AgentOption): SessionMode {
  return option.kind === 'unavailable' &&
    (NO_AGENT_REASONS as readonly string[]).includes(option.reason) &&
    !option.launch
    ? 'not-chosen'
    : 'fresh';
}

/**
 * The Sessions the dialog lists. A chosen Session the Runtime no longer lists stays: an explicit
 * choice is never replaced by another one on its own; so does the one that was the default, to say
 * why it is not. When the Runtime left older Sessions out of a long list, it may only be one of them,
 * so it stays as it was last seen and the start judges it; otherwise the step may not continue it any
 * more and it is unavailable.
 */
function listedSessions(
  options: SessionOptions,
  /** The last entry seen for each Session that stays (its real agent and origin). */
  kept: readonly (SessionReuseOption | undefined)[],
): readonly SessionReuseOption[] {
  const listed = [...options.reuse];
  for (const last of kept) {
    if (last && !listed.some((entry) => entry.sessionId === last.sessionId)) {
      const { reason: _reason, detail: _detail, cause: _cause, until: _until, ...seen } = last;
      listed.push(options.omitted ? last : { ...seen, available: false });
    }
  }

  return listed;
}

/** The Session the main action of the place that opened the dialog stood for. */
function sessionDefaultOf(shown: AgentOption | undefined): StartDefault | undefined {
  const value = startDefaultOf(shown);

  return value?.kind === 'session' ? value : undefined;
}

/** A refusal that names only its reason keeps the agent and the Sessions the check offered. */
function withChoicesOf(
  refusal: Extract<AgentOption, { kind: 'unavailable' }>,
  checked: AgentOption | undefined,
): AgentOption {
  if (refusal.launch || !checked) {
    return refusal;
  }

  const { launch, session, recommendation, stoppedProviders, providerRequired, modelRequired } =
    checked;

  return {
    ...(launch ? { launch } : {}),
    ...(session ? { session } : {}),
    ...(recommendation ? { recommendation } : {}),
    ...(stoppedProviders ? { stoppedProviders } : {}),
    ...(providerRequired ? { providerRequired } : {}),
    ...(modelRequired ? { modelRequired } : {}),
    ...refusal,
  };
}

/**
 * What holds the checkout, when that is why nothing can start in it (an agent, or an unfinished Git
 * operation, which has no Session): whatever is selected waits. The agent's
 * Session is the holder the Runtime names, else (a Turn without an agent attempt has none) the listed
 * Session that is busy.
 */
function checkoutHoldOf(option: AgentOption | undefined, specId: string) {
  const operation = gitOperationOf(option);
  if (operation) {
    return { unknown: false, session: undefined, operation };
  }

  if (option?.kind !== 'unavailable' || option.reason !== 'checkout-busy') {
    return undefined;
  }

  const { holder, cause } = option;
  const unknown = holder
    ? holder.kind === 'agent-outcome-unknown'
    : cause === 'holder-outcome-unknown';
  const listed = holder
    ? undefined
    : option.session?.reuse.find(
        ({ reason }) => reason === (unknown ? 'session-outcome-unknown' : 'session-busy'),
      );
  const session =
    holder && 'subject' in holder
      ? { specId: holder.subject.specId, sessionId: holder.sessionId }
      : listed && { specId, sessionId: listed.sessionId };

  return { unknown, session, operation: undefined };
}

/** The dialog links nowhere: a gate of the next attempt is named, its fix is on its page. */
const NO_LINKS: NowLinks = {};

/**
 * Run with agent (or Hand to agent, from the owner's own attempt): what happens, what blocks the start (read from the Runtime when the dialog opens,
 * before anything is sent) and the Session the attempt runs in. The footer is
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
  shown,
  switchFrom,
}: AgentStartDialogProps) {
  const [pickerInteractionActive, setPickerInteractionActive] = useState(false);
  const { t, i18n } = useTranslation();
  const now = useNow();
  const { managedSessionsApi, specificationApi, operationsApi, workflowExecutionApi } =
    useAppServices();
  const queryClient = useQueryClient();
  const switching = switchFrom !== undefined;
  const { check, start, progressUrl } = useAgentStart(
    subject,
    step.id,
    open && !switching,
    handOver,
    intent,
  );
  const target: WorkflowSubjectRef =
    subject.taskId === undefined
      ? { specId: subject.specId }
      : { specId: subject.specId, taskId: subject.taskId };
  // Switch agent…: the interrupt of attempt A, then the start of the step's next attempt.
  const interruptKey = useRequestKey();
  const interrupt = useMutation({
    mutationFn: (request: {
      readonly work: 'none' | 'commit' | 'set-aside' | 'discard';
      readonly digest: string;
    }) => {
      const sent = {
        step: switchFrom?.step ?? step.id,
        attempt: switchFrom?.attempt ?? 0,
        work: request.work,
        interruptsDigest: request.digest,
        // Discard (ADR 0037): this dialog is the owner's confirmation; the work stays recoverable.
        ...(request.work === 'discard' ? { confirmDestructive: true as const } : {}),
      };

      return workflowExecutionApi.interruptAgentExecution(target, {
        requestId: interruptKey.next(sent),
        ...sent,
      });
    },
    onSettled: (_result, error) => interruptKey.settled(error ?? undefined),
  });
  const interrupted = interrupt.isSuccess;
  // The interrupt can succeed while its commit of A's work failed or still runs: then the work is
  // not secured, and no agent starts (ADR 0036; its Retry commit and Commit as owner… are the step's).
  const interruptCommit =
    interrupt.data && interrupt.variables
      ? interruptCommitOf(interrupt.data, interrupt.variables.work)
      : undefined;
  const unsecured = interruptCommit !== undefined && interruptCommit.state !== 'secured';
  const interruptCheck = useQuery({
    queryKey: [
      'workflow',
      'interrupt-check',
      subject.specId,
      subject.taskId ?? null,
      switchFrom?.step ?? null,
      switchFrom?.attempt ?? null,
    ],
    queryFn: ({ signal }) =>
      workflowExecutionApi.checkAgentInterrupt(
        target,
        { step: switchFrom!.step, attempt: switchFrom!.attempt },
        signal,
      ),
    // Read when the dialog opens; once A ended, what it showed stays as it was.
    enabled: open && switching && !interrupted && !interrupt.isPending,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
  });
  const interruptOption = interruptCheck.data?.interrupt;
  // Switch agent, set work aside… / discard work… (ADR 0037): A's files are set back and kept
  // recoverable instead of committed; refused before the click when the check says they cannot be
  // secured exactly.
  const securing = switchFrom?.secure;
  const secureRefusal = securing !== undefined ? secureRefusalOf(interruptOption) : undefined;
  const successor = interruptCheck.data?.successor;
  // What the start is doing while it runs: the Runtime's stages, not a bare "Starting…".
  const startProgress = useOperationProgress({
    api: operationsApi,
    streamUrl: progressUrl,
    enabled: start.isPending,
  });
  const workspace = useSpecificationWorkspace(subject.specId, specificationApi).data;
  // A Task is named by its title, as everywhere else (dogfood 4b: the dialog named its key).
  const task =
    subject.taskId === undefined
      ? undefined
      : (workspace?.taskGroups
          .flatMap((group) => group.tasks)
          .find((candidate) => candidate.id === subject.taskId)?.title ?? subject.taskId);
  const [chosen, setChosen] = useState<FreshChoice | undefined>(initialChoice);
  // Only a switch names the notes attempt A resolved (its details).
  const notes = useAgentNotes(subject.specId, switching);
  const resolvedNotes =
    switchFrom?.attemptId !== undefined ? notesResolvedBy(notes.entries, switchFrom.attemptId) : [];

  const startRefusal = start.isError ? optionOfRefusal(start.error) : undefined;
  // During a Git operation a switch is refused whatever becomes of A's work, so its whole dialog
  // waits for it, as the Git state has it now: a refusal it caused says nothing once it ended.
  const git = useCheckoutGitState(subject.specId, { onlyDuringOperation: true });
  const operationNow = gitOperationHolding(git.state, 'commit');
  const operationRead = interrupted ? undefined : gitOperationOf(successor?.agent);
  const switchHold = switching ? (operationNow ?? operationRead) : undefined;
  const interruptError =
    interrupt.isError && !workflowRefusalOf(interrupt.error).gitOperation
      ? interrupt.error
      : undefined;
  const refusal = switching && gitOperationOf(startRefusal) ? undefined : startRefusal;
  // The Runtime judged the chosen Session again at the start and refused it: said in the dialog, and
  // the check is read again, so the list shows how the Sessions are now and not only at the refusal.
  const sessionRefused =
    refusal?.kind === 'unavailable' &&
    refusal.reason === 'session-unavailable' &&
    start.variables?.session?.kind === 'reuse';
  // An agent took the checkout first: the dialog waits for it as it does before a start. (A switch
  // reads another check, which its own Check again repeats.)
  const checkoutRefused =
    !switching &&
    refusal?.kind === 'unavailable' &&
    (refusal.reason === 'checkout-busy' || gitOperationOf(refusal) !== undefined);
  const refusedOption =
    (sessionRefused || checkoutRefused) && check.dataUpdatedAt > start.submittedAt
      ? undefined
      : checkoutRefused
        ? withChoicesOf(refusal, check.data?.agent)
        : refusal;
  // The default a start was refused with (it changed) stands until a check read after it.
  const [renewed, setRenewed] = useState<{ readonly agent: AgentOption; readonly at: number }>();
  const checkedOption = switching ? successor?.agent : check.data?.agent;
  const option: AgentOption | undefined =
    refusedOption ??
    (renewed && checkedOption && (switching || check.dataUpdatedAt <= renewed.at)
      ? withDefaultOf(checkedOption, renewed.agent)
      : checkedOption);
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
  // While the owner changed nothing the dialog follows the default, and says when it became another;
  // after "New session" was chosen by hand, the same for its agent until one is chosen.
  const untouched = chosen === undefined && pickedSession === undefined;
  const currentDefault = untouched
    ? startDefaultOf(option)
    : chosen === undefined && pickedSession?.kind === 'fresh'
      ? freshDefaultOf(option)
      : undefined;
  const [seenDefault, setSeenDefault] = useState<StartDefault | undefined>(() =>
    untouched ? sessionDefaultOf(shown) : undefined,
  );
  // The Session that was the default until it changed: still listed, with why it is not any more.
  const [formerSession, setFormerSession] = useState<SessionReuseOption>();
  const [change, setChange] = useState<{
    readonly before?: StartDefault;
    readonly refused: boolean;
  }>();
  if (currentDefault && !(seenDefault && sameDefault(seenDefault, currentDefault))) {
    setSeenDefault(currentDefault);
    if (seenDefault) {
      setFormerSession(seenDefault.kind === 'session' ? seenDefault.session : formerSession);
      setChange({
        before: seenDefault,
        refused: change?.refused === true && change.before === undefined,
      });
    }
  }

  // A continuation always runs in a new Session (Session reuse is not offered to it).
  const sessionOptions = switching ? undefined : option?.session;
  // Each Session to continue as last seen (the opener's, then every check's): a chosen one the
  // Runtime stops listing keeps its own agent and title, never the new Session's.
  const seenReuse = useRef(
    new Map<string, SessionReuseOption>(
      shown?.session?.reuse.map((entry) => [entry.sessionId, entry]),
    ),
  );
  useEffect(() => {
    for (const entry of sessionOptions?.reuse ?? []) {
      seenReuse.current.set(entry.sessionId, entry);
    }
  }, [sessionOptions]);
  const selection: SessionSelection | undefined = sessionOptions
    ? (pickedSession ?? initialSelection(sessionOptions))
    : undefined;
  const sessions = sessionOptions
    ? listedSessions(sessionOptions, [
        selection?.kind === 'reuse' ? seenReuse.current.get(selection.sessionId) : undefined,
        formerSession,
      ])
    : [];
  const continued =
    selection?.kind === 'reuse'
      ? sessions.find((entry) => entry.sessionId === selection.sessionId)
      : undefined;
  // A chosen Session the dialog never saw (no agent, no title to show): still chosen, never a new
  // Session's layout or start in its place.
  const keptUnseen = selection?.kind === 'reuse' && continued === undefined;
  // With no Session that could be continued, now or later, there is no choice to show.
  const sessionChoice = selection?.kind === 'reuse' || sessions.some(choosable);
  const fresh = mode === 'fresh' && continued === undefined && !keptUnseen;
  const reusingSession = !switching && selection?.kind === 'reuse';
  const startStages = start.isPending
    ? agentStartProgressSteps(startProgress.steps, { reusing: reusingSession })
    : [];
  const given = handOver?.answers;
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
    : reusingSession
      ? {
          title: t('workflowExecution.agent.continueTitle', { step: step.title || step.id }),
          description: subject.taskId === undefined ? undefined : task,
          submit: t('workflowExecution.agent.submitContinue'),
          submitting: t('workflowExecution.agent.submittingContinue'),
        }
      : {
          title: t('workflowExecution.agent.title', { step: step.title || step.id }),
          description: subject.taskId === undefined ? undefined : task,
          submit: t('workflowExecution.agent.submit'),
          submitting: t('workflowExecution.agent.submitting'),
        };

  const providers = useQuery({
    queryKey: ['workflow', 'agent-providers', subject.specId],
    queryFn: ({ signal }) => managedSessionsApi.providers({ specId: subject.specId }, signal),
    enabled: open && launch !== undefined,
    retry: false,
  });
  const stopped = option?.stoppedProviders ?? [];
  const resetText = (until: string | undefined) => limitResetText(t, until, i18n.language, now);
  const catalogue: AgentCatalogue = providers.data
    ? {
        status: 'ready',
        catalogue: startCatalogueFromProviders(
          withStoppedProviders(providers.data.items, option && (option.stoppedProviders ?? [])),
        ),
        providers: providers.data.items,
        // A start refused by that limit gives way to the new check.
        limits: providerLimitsSource(managedSessionsApi, subject.specId, () => start.reset()),
      }
    : providers.isError
      ? { status: 'error' }
      : { status: 'loading' };
  // The effort the owner last ran this work with on the same model (Create's choice included) is
  // carried into this start; else the agent settings' effort.
  const carriedOf = ({ provider: providerId, model: modelId }: AgentLaunch) =>
    catalogue.status === 'ready'
      ? carriedEffort(
          workspace?.sessions,
          subject,
          { providerId, modelId },
          catalogue.providers
            .find((provider) => provider.providerId === providerId)
            ?.models.find((model) => model.modelId === modelId)?.efforts,
        )
      : undefined;
  // After a finding came back the Runtime asks for more effort: what ran before is not carried.
  const recommendation = option?.recommendation;
  const launchEffort =
    recommendation?.reason === 'repeated-finding'
      ? launch?.effort
      : ((launch && carriedOf(launch)) ?? launch?.effort);
  const choice: FreshChoice =
    chosen ??
    (launch
      ? {
          providerId: launch.provider,
          modelId: launch.model,
          ...(launchEffort ? { effort: launchEffort } : {}),
        }
      : { providerId: '', modelId: '' });
  // A default by the effort the dialog shows for it, not the one it would have without earlier work.
  const defaultLabel = (value: StartDefault, reason?: string) => {
    const effort =
      value.kind === 'agent' && reason !== 'repeated-finding' ? carriedOf(value.launch) : undefined;

    return startDefaultLabel(
      t,
      value.kind === 'agent' && effort ? { ...value, launch: { ...value.launch, effort } } : value,
      catalogue,
    );
  };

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
  // Nobody is preselected: the note above the choice says why, also when nobody can start.
  const noDefault =
    recommendation?.state === 'none' &&
    fresh &&
    agentUnassigned &&
    (option?.kind === 'available' || option?.reason === 'provider-not-ready');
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
    setChange(undefined);
    setChosen(providerDrafts.select(pickerChoice, next));
  };

  // A provider that is not ready only blocks the agent the workflow
  // preselected: for a new Session the owner may pick a ready one (D18), and the start checks it
  // again. A continued Session has no picker.
  const checkoutHold = switching ? undefined : checkoutHoldOf(option, subject.specId);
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
    switchHold === undefined &&
    // The whole dialog waits for the checkout and says so once.
    checkoutHold === undefined &&
    // The selected Session says on its card why it cannot be continued; the new Session's agent is
    // not what it waits for.
    !(option.reason === 'session-unavailable' && continued !== undefined) &&
    !(
      option.reason === 'provider-not-ready' &&
      refusedOption === undefined &&
      continued?.available === false
    ) &&
    (refusedOption !== undefined || !((pickable && chosenReady) || noDefault));
  const canStart =
    !start.isPending &&
    refusedOption === undefined &&
    // The dialog shows no agent of a new Session yet: nothing starts that the owner has not seen.
    !(fresh && catalogue.status === 'loading') &&
    !keptUnseen &&
    (continued !== undefined
      ? option?.kind === 'available' && continued.available
      : !modelUnassigned &&
        !agentUnassigned &&
        ((option?.kind === 'available' && chosenReady) || (pickable && chosenReady)));
  const switchReady =
    !switching ||
    (switchHold === undefined &&
      (interrupted ||
        (interruptOption?.kind === 'available' &&
          secureRefusal === undefined &&
          !interrupt.isPending &&
          interruptError === undefined)));
  // The next attempt's own readiness and entry gates: the new agent would not start, so the switch
  // that starts it waits (the interrupt alone stays available).
  const successorGates = switching && !interrupted ? (successor?.blockers ?? []) : [];
  const successorBlocked =
    switching && (option?.kind === 'unavailable' || successorGates.length > 0);
  const otherRefusal = start.isError && !startRefusal;
  // The limits the picker shows, for the selected agent whatever Session it works in.
  const limits = useProviderLimitsState(
    open && catalogue.status === 'ready' ? catalogue.limits : undefined,
  );
  const usedUpOf = (provider: string): { readonly until?: string } | undefined => {
    const { state, until } = providerLimitState(limits.readings?.get(provider), now);

    return state === 'used-up' ? { ...(until ? { until } : {}) } : undefined;
  };

  // Whether an agent the message about nobody being selected does not speak of can still be chosen: next
  // to the author's any other one, next to used-up limits one outside the role that has not used its own.
  const someUsedUp = recommendation?.excluded.some(({ reason }) => reason === 'limit-used-up');
  const othersCanStart =
    option?.kind === 'available' &&
    (recommendation?.cause === 'none-available' ||
      (catalogue.status === 'ready' &&
        catalogue.catalogue.providers.some(({ id }) => {
          const passed = recommendation?.excluded.find(({ provider }) => provider === id);

          return (
            agentCanStart(catalogue.catalogue, id) &&
            (recommendation?.cause === 'none-suitable'
              ? passed?.reason !== 'author'
              : passed === undefined && (!someUsedUp || usedUpOf(id) === undefined))
          );
        })));

  // A limit that was used up or renewed may change the default: the check is read again. It never
  // starts anything and never replaces a choice of the owner.
  const limitStates =
    limits.readings &&
    [...limits.readings]
      .map(([provider, reading]) => `${provider}:${providerLimitState(reading, now).state}`)
      .sort()
      .join();
  const seenLimits = useRef<string>(undefined);
  const mayRead = open && !start.isPending && !interrupt.isPending && !interrupted;
  const { refetch: readOption } = switching ? interruptCheck : check;
  const { refetch: readProviders } = providers;
  const readCheck = useCallback(
    () => Promise.all([readOption(), readProviders()]),
    [readOption, readProviders],
  );
  useEffect(() => {
    if (limitStates === undefined || !mayRead) {
      return;
    }

    if (seenLimits.current !== undefined && seenLimits.current !== limitStates) {
      void readCheck();
    }

    seenLimits.current = limitStates;
  }, [limitStates, mayRead, readCheck]);
  // The reset that a stopped agent waits for has passed: the check says whether it can start.
  const resetPassed = stopped.some(({ until }) => until !== undefined && Date.parse(until) <= now);
  useEffect(() => {
    if (resetPassed && mayRead) {
      void readCheck();
    }
  }, [resetPassed, mayRead, readCheck]);

  // The mark comes from the check, the bars from the limits: when the bars do not show yet what a
  // recommendation rests on (a limit that was just renewed), they are read once more per check.
  const recommendedFresh =
    recommendation?.state === 'recommended' && option?.session?.preferred.kind !== 'reuse'
      ? launch?.provider
      : undefined;
  const barsBehind =
    recommendedFresh !== undefined &&
    limits.readings !== undefined &&
    ['used-up', 'unknown'].includes(
      providerLimitState(limits.readings.get(recommendedFresh), now).state,
    );
  const checkedAt = switching ? interruptCheck.dataUpdatedAt : check.dataUpdatedAt;
  useEffect(() => {
    if (barsBehind && open) {
      void queryClient.invalidateQueries({ queryKey: ['session-provider-limits'] });
    }
  }, [barsBehind, checkedAt, open, queryClient]);

  // What the default is worth is said at the agent or the Session it is about.
  const freshDefault = sessionOptions?.preferred.kind !== 'reuse';
  const recommended = recommendation?.state === 'recommended';
  const marks = new Map<string, AgentMark>(
    recommendation?.excluded
      .filter(({ reason }) => reason === 'author')
      .map(({ provider }) => [
        provider,
        { text: t('workflowExecution.agent.recommendation.author') },
      ]),
  );
  if (recommended && freshDefault && launch) {
    marks.set(launch.provider, {
      recommended: true,
      ...(recommendation.reason
        ? {
            text: t(
              recommendation.raisedEffort
                ? 'workflowExecution.agent.recommendation.raisedEffort'
                : `workflowExecution.agent.recommendation.reason.${recommendation.reason}`,
            ),
          }
        : {}),
    });
  }

  const selectedProvider = continued?.launch.provider ?? (fresh ? choice.providerId : '');
  // A stopped agent cannot start: its card says so, and there is no start to warn about.
  const spent =
    selectedProvider && !stopped.some(({ provider }) => provider === selectedProvider)
      ? usedUpOf(selectedProvider)
      : undefined;
  // The Runtime names the work mode for the launch it resolved; another choice may run in another
  // mode, so it is shown only for that one. A continued Session keeps its own mode.
  const sameAsLaunch =
    !modelUnassigned && choice.providerId === launch?.provider && choice.modelId === launch.model;
  const workModeTitle = option?.kind === 'available' ? option.workMode?.title : undefined;
  const role = roleName ?? t('workflowExecution.agent.roleFallback');
  // The role as the definitions name it ("Reviewer"), in the reasons that are about its settings.
  const settingsRole = archetypeName || role;
  const unavailableWhy = (entry: SessionReuseOption, selected: boolean): string | undefined => {
    const never = (why: string) =>
      selected && sessionOptions?.canStartFresh
        ? `${why} ${t('workflowExecution.agent.session.unavailable.freshInstead')}`
        : why;
    if (sessionOptions?.reuse.some((listed) => listed.sessionId === entry.sessionId) === false) {
      return never(t('workflowExecution.agent.session.unavailable.notOffered'));
    }

    // It holds the checkout: that is what the dialog says, for every choice.
    if (temporarilyUnavailable(entry) && entry.sessionId === checkoutHold?.session?.sessionId) {
      return undefined;
    }

    // For now only: the selected one also says what helps, while another choice could start.
    const helps = selected && checkoutHold === undefined;
    switch (entry.reason) {
      case 'session-busy':
        return [
          t('workflowExecution.agent.session.unavailable.sessionBusy'),
          ...(helps ? [t('workflowExecution.agent.session.unavailable.waitOrChoose')] : []),
        ].join(' ');
      case 'session-outcome-unknown':
        return [
          t('workflowExecution.agent.session.unavailable.outcomeUnknown'),
          ...(helps ? [t('workflowExecution.agent.session.unavailable.checkOutcome')] : []),
        ].join(' ');
      case 'provider-not-ready':
        // The card's status says it.
        if (entry.cause === 'provider-limit' || entry.cause === 'agent-unavailable') {
          return resetText(entry.until);
        }

        return [
          t('workflowExecution.agent.session.unavailable.providerNotReady'),
          ...(selected && entry.detail ? [entry.detail] : []),
        ].join(' ');
      case 'session-policy':
        return never(
          t('workflowExecution.agent.session.unavailable.sessionPolicy', { role: settingsRole }),
        );
      case 'session-archived':
        return never(t('workflowExecution.agent.session.unavailable.sessionArchived'));
      case 'session-missing':
      case undefined:
        return never(t('workflowExecution.agent.session.gone'));
    }
  };

  // The checkout is busy (whatever is selected), or the selected Session cannot be continued only for
  // now: the dialog waits with the choice kept and unlocks the start by itself.
  const passing = continued !== undefined && temporarilyUnavailable(continued);
  const waiting = open && !start.isPending && (passing || checkoutHold !== undefined);
  useSessionWait({
    waiting,
    turnOf: !waiting
      ? undefined
      : checkoutHold
        ? checkoutHold.session?.sessionId
        : passing && continued.reason !== 'provider-not-ready'
          ? continued.sessionId
          : undefined,
    api: managedSessionsApi,
    read: () => check.refetch(),
  });
  // The end of the wait is announced (the button changes without a word).
  const [waited, setWaited] = useState(false);
  if (waiting && !waited) {
    setWaited(true);
  }

  const pickSession = (picked: SessionSelection) => {
    // A refusal was for the earlier choice; the other one is checked again as the dialog opened.
    if (start.isError) {
      start.reset();
      void check.refetch();
    }

    setWaited(false);
    setChange(undefined);
    // The agent of the picked choice is not another default of the earlier one.
    setSeenDefault(undefined);
    setPickedSession(picked);
  };

  // New session | Existing session: the existing ones open at the one looked at last, else the default.
  const [lastReuse, setLastReuse] = useState<SessionSelection>();
  const pickKind = (kind: string) => {
    if (kind === 'fresh') {
      setLastReuse(selection);
      pickSession({ kind: 'fresh' });

      return;
    }

    const first = sessionOptions ? initialReuse(sessionOptions) : undefined;
    const last = lastReuse && sessionOptions ? reuseOf(sessionOptions, lastReuse) : undefined;
    const next = last && choosable(last) ? last : first;
    if (next) {
      pickSession(reuseSelection(next));
    }
  };

  // Once the checkout is free, the refusal is over only when the start can run; whatever blocks it
  // by then is the one message.
  const startRefused =
    (checkoutRefused &&
      (checkoutHold !== undefined || (canStart && gitOperationOf(refusal) === undefined))) ||
    (sessionRefused && (continued !== undefined || !refusedOption));
  // One status in the dialog: a switch says what happens to the work as a fact under any other.
  const switchHasStatus =
    blocked ||
    successorGates.length > 0 ||
    change !== undefined ||
    noDefault ||
    spent !== undefined ||
    (fresh && recommendation?.insteadOfSession !== undefined);
  // The holder's Session under the name its card has.
  const holderListed = sessions.find(
    (entry) => entry.sessionId === checkoutHold?.session?.sessionId,
  );
  // Why nothing can start in the checkout now, in one place whatever is selected.
  const checkoutWait =
    checkoutHold === undefined ? undefined : checkoutHold.operation ? (
      <GitOperationText specId={subject.specId} operation={checkoutHold.operation} />
    ) : checkoutHold.unknown ? (
      <>
        {t('workflowExecution.agent.session.checkout.unknown')}
        {checkoutHold.session ? (
          <>
            {' '}
            {t('workflowExecution.agent.session.checkout.checkOutcome')}
            <HoldSessionLine
              {...checkoutHold.session}
              title={holderListed && reuseSessionDisplayTitle(t, holderListed)}
              linkClassName="underline"
            />
          </>
        ) : null}
      </>
    ) : (
      t('workflowExecution.agent.session.checkout.busy')
    );

  const blockerRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  // A refused start leaves focus on the button that was disabled by it; the alert takes it.
  useEffect(() => {
    if (start.isError) {
      const target = blockerRef.current?.querySelector<HTMLElement>('button') ?? blockerRef.current;
      target?.focus();
    }
  }, [start.isError, start.error]);
  useEffect(() => {
    if (change?.refused) {
      noteRef.current?.focus();
    }
  }, [change?.refused]);

  // In a switch the check is the interrupt's (with the next agent's option and gates).
  const checkAgain = () => {
    start.reset();
    void readCheck();
    // It says who ends the wait for the files.
    void git.refetch();
  };

  // A start refused only because the Runtime was still checking the provider passes by itself: the
  // dialog checks again, and the refusal gives way once a check no longer says it is checking.
  usePolling(providerChecking(refusedOption), async () => {
    const agent = switching
      ? (await interruptCheck.refetch()).data?.successor?.agent
      : (await check.refetch()).data?.agent;
    if (agent && !providerChecking(agent)) {
      start.reset();
    }
  });

  // The check met an operation the Git state never saw: it is read until both agree.
  usePolling(
    open && operationRead !== undefined && operationNow === undefined,
    interruptCheck.refetch,
    OPERATION_POLL_MS,
  );

  // The owner closing the dialog (Cancel, Esc, outside): a start still being sent is not followed.
  const close = (next: boolean) => {
    if (!next) {
      intent?.cancel();
    }

    onOpenChange(next);
  };

  const startNext = () => {
    const session = switching
      ? { session: { kind: 'fresh' as const } }
      : selection
        ? { session: selection }
        : {};
    // The default as it was shown: refused when it is another one by now.
    const { preferred } = option?.session ?? { preferred: { kind: 'fresh' as const } };
    const acceptsDefault =
      untouched &&
      recommendation !== undefined &&
      (selection?.kind === 'reuse'
        ? preferred.kind === 'reuse' && preferred.sessionId === selection.sessionId
        : fresh && preferred.kind === 'fresh' && sameAsLaunch);
    // An effort taken over from earlier work is no choice: the default is still judged, by its own.
    const accepted =
      selection?.kind === 'reuse' || choice.effort === launch?.effort
        ? true
        : { ...(launch?.effort ? { effort: launch.effort } : {}) };
    start.mutate(
      {
        // The agent the dialog shows, also while the catalogue is loading or could not be read.
        ...(fresh && choice.providerId !== ''
          ? {
              ...session,
              provider: choice.providerId,
              model: choice.modelId,
              ...(choice.effort ? { effort: choice.effort } : {}),
            }
          : session),
        ...(acceptsDefault ? { asRecommended: accepted } : {}),
      },
      {
        // Following the start is the intent's (settled by the start itself); this only closes.
        onSuccess: () => onOpenChange(false),
        onError: (error) => {
          const refused = optionOfRefusal(error);
          if (refused?.kind === 'unavailable' && refused.reason === 'recommendation-changed') {
            setRenewed({ agent: refused, at: Date.now() });
            setChange({ refused: true });
            start.reset();
            if (!switching) {
              void check.refetch();
            }

            return;
          }

          if (
            refused?.kind === 'unavailable' &&
            (refused.reason === 'session-unavailable' ||
              refused.reason === 'checkout-busy' ||
              refused.reason === 'git-operation-in-progress' ||
              refused.cause === 'provider-limit' ||
              refused.cause === 'agent-unavailable')
          ) {
            void check.refetch();
            void providers.refetch();
          }
        },
      },
    );
  };

  // Switch agent…: A ends and its work is committed first; B starts only once that answered. A start
  // that then fails leaves A's work committed: the dialog says so and Run with agent tries again.
  const secure = async () => {
    if (interruptOption?.kind !== 'available') {
      return false;
    }

    try {
      const work = securing ?? interruptOption.work;
      const result = await interrupt.mutateAsync({ work, digest: interruptOption.digest });

      return interruptCommitOf(result, work).state === 'secured';
    } catch {
      return false;
    } finally {
      void invalidateAfterTaskChange(queryClient, subject.specId);
    }
  };

  const submit = async () => {
    if (switching && (unsecured || (!interrupted && !(await secure())))) {
      return;
    }

    startNext();
  };

  const commitWithoutStarting = async () => {
    if (await secure()) {
      onOpenChange(false);
    }
  };

  const checkInterruptAgain = () => {
    interrupt.reset();
    void interruptCheck.refetch();
  };

  const switchStages =
    switching && (interrupt.isPending || interrupted) && (interrupt.isPending || start.isPending)
      ? [
          {
            id: 'securing',
            label:
              interruptOption?.kind === 'available' && interruptOption.work === 'none'
                ? message('switchAgent.dialog.progress.securingNone', {
                    attempt: switchFrom.attempt,
                  })
                : securing === 'set-aside'
                  ? message('switchAgent.dialog.progress.securingSetAside', {
                      attempt: switchFrom.attempt,
                    })
                  : securing === 'discard'
                    ? message('switchAgent.dialog.progress.securingDiscard', {
                        attempt: switchFrom.attempt,
                      })
                    : message('switchAgent.dialog.progress.securing', {
                        attempt: switchFrom.attempt,
                      }),
            status: interrupt.isPending ? ('running' as const) : ('done' as const),
          },
          ...(startStages.length > 0
            ? startStages
            : [
                {
                  id: 'starting',
                  label: message('switchAgent.dialog.progress.starting', {
                    agent: chosenProvider?.title ?? choice.providerId,
                  }),
                  short: message('switchAgent.dialog.progress.startingShort', {
                    agent: chosenProvider?.title ?? choice.providerId,
                  }),
                  status: interrupt.isPending ? ('pending' as const) : ('running' as const),
                },
              ]),
        ]
      : [];
  const switchCopy = switchFrom
    ? {
        title: t('switchAgent.dialog.title'),
        description: t('switchAgent.dialog.description', {
          step: step.title || step.id,
          attempt: switchFrom.attempt,
          next: switchFrom.attempt + 1,
        }),
        // Why A stopped, short: the limit's kind when it was one (the picker names it too).
        why:
          switchFrom.limit !== undefined
            ? {
                usage: t('switchAgent.limitHint.usage'),
                rate: t('switchAgent.limitHint.rate'),
                budget: t('switchAgent.limitHint.budget'),
                unspecified: t('switchAgent.limitHint.unspecified'),
              }[switchFrom.limit]
            : switchFrom.cause,
        submit: interrupted
          ? t('workflowExecution.agent.submit')
          : switchSubmit(
              t,
              securing,
              interruptOption?.kind === 'available' && interruptOption.work === 'commit',
            ),
      }
    : undefined;
  const busy = interrupt.isPending || start.isPending;
  const launching = start.isPending || (switching && interrupt.isPending);

  // The title names the step; a Task is named below it. Nothing else needs saying here.
  const description = switchCopy?.description ?? copy.description;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        closeLabel={t('common.close')}
        onOpenAutoFocus={focusInitial}
        stabilizeSize={
          pickerInteractionActive &&
          Boolean(option) &&
          !check.isPending &&
          (!fresh || catalogue.status === 'ready')
        }
        sizeRevision={`${selection?.kind}:${selection?.kind === 'reuse' ? selection.sessionId : ''}:${choice.providerId}`}
      >
        <DialogHeader>
          {/* It keeps naming the operation while the agent starts; the progress below is the status. */}
          <DialogTitle>{switchCopy?.title ?? copy.title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {/* The scroll area reaches past the cards, so it does not cut their focus ring. */}
        <DialogBody className="-mx-1.5 px-1.5">
          <div
            className="grid content-start gap-6"
            data-start-scroll-content=""
            aria-busy={switching ? interruptCheck.isFetching : check.isPending}
          >
            {!launching && given && given.fixed + given.disputed > 0 ? (
              <Typography
                as="p"
                variant="body-sm"
                className="text-content-secondary"
                data-hand-answers=""
              >
                {t('workflowExecution.findings.answer.hand.given', {
                  fixed: given.fixed,
                  disputed: given.disputed,
                })}
                {given.waiting.length > 0
                  ? ` ${t('workflowExecution.findings.answer.hand.left', { number: given.waiting.length })}`
                  : null}
              </Typography>
            ) : null}
            {switchFrom ? (
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <Typography as="p" variant="body-md" className="text-content-primary">
                  {switchFrom.agent}
                </Typography>
                {switchCopy?.why ? (
                  <Typography as="p" variant="body-sm" className="text-content-secondary">
                    {switchCopy.why}
                  </Typography>
                ) : null}
              </div>
            ) : null}
            {switchHold && !unsecured && !launching ? (
              <InlineNote tone="attention" role="status">
                <GitOperationText specId={subject.specId} operation={switchHold} />
              </InlineNote>
            ) : null}
            {switchFrom && (!switchHold || interrupted || launching) ? (
              <SwitchState
                switchFrom={switchFrom}
                check={interruptCheck}
                interruptError={interruptError}
                interrupted={interrupted}
                securing={interrupt.isPending}
                startFailed={interrupted && start.isError}
                commit={interruptCommit}
                onCheckAgain={checkInterruptAgain}
              />
            ) : null}
            {!switching && check.isPending ? (
              <p role="status" className="text-body-sm text-content-secondary">
                {t('workflowExecution.agent.checking')}
              </p>
            ) : null}
            {check.isError && !option ? (
              <InlineNote
                announce="alert"
                tone="attention"
                title={t('workflowExecution.agent.checkFailedTitle')}
                actions={<CheckAgainButton checking={check.isFetching} onCheckAgain={checkAgain} />}
              >
                {t('workflowExecution.agent.checkFailedBody')}
              </InlineNote>
            ) : null}
            {blocked ? (
              <div ref={blockerRef} tabIndex={-1} className="outline-none">
                <AgentBlocker
                  inDialog
                  option={option}
                  specId={subject.specId}
                  step={step.title || step.id}
                  role={roleName}
                  checking={check.isFetching}
                  onCheckAgain={checkAgain}
                  urgent={refusedOption !== undefined}
                  filesWait={git.state?.waits.runWithAgent}
                />
              </div>
            ) : null}
            {checkoutHold && !startRefused && !launching ? (
              <InlineNote
                tone={checkoutHold.unknown || checkoutHold.operation ? 'attention' : 'info'}
                role="status"
                data-checkout-wait=""
              >
                {checkoutWait}
              </InlineNote>
            ) : null}
            {startRefused ? (
              <div ref={blockerRef} tabIndex={-1} className="outline-none">
                <InlineNote
                  role="alert"
                  tone="attention"
                  title={t('workflowExecution.agent.session.refusedTitle')}
                >
                  {checkoutWait ??
                    (checkoutRefused
                      ? t('workflowExecution.agent.session.checkout.freed')
                      : t('workflowExecution.agent.session.refusedBody'))}
                </InlineNote>
              </div>
            ) : null}
            {otherRefusal ? (
              <WorkflowRefusalAlert inDialog error={start.error} specId={subject.specId} />
            ) : null}
            {launching ? (
              <div
                className="grid gap-0.5 text-body-sm text-content-secondary [overflow-wrap:anywhere]"
                data-launch-target-summary=""
              >
                <span className="text-content-primary">
                  {continued
                    ? reuseSessionDisplayTitle(t, continued)
                    : reusingSession
                      ? t('workflowExecution.agent.session.earlier')
                      : t('workflowExecution.agent.session.option.fresh')}
                </span>
                {continued ? (
                  <span>{launchLabel(continued.launch, catalogue)}</span>
                ) : choice.providerId ? (
                  <span>
                    {launchLabel(
                      {
                        provider: choice.providerId,
                        model: choice.modelId,
                        ...(choice.effort ? { effort: choice.effort } : {}),
                      },
                      catalogue,
                    )}
                  </span>
                ) : null}
              </div>
            ) : null}
            {switchStages.length > 0 ? (
              <OperationProgress
                steps={switchStages}
                label={message('switchAgent.dialog.progressLabel')}
              />
            ) : startStages.length > 0 ? (
              <OperationProgress steps={startStages} label={agentStartProgressLabel} />
            ) : launching ? (
              <div role="status" data-launch-progress-fallback="">
                <OperationProgress
                  steps={[]}
                  label={agentStartProgressLabel}
                  neutral={{
                    label: message(
                      reusingSession
                        ? 'workflowExecution.agent.progress.preparing-session'
                        : 'workflowExecution.agent.progress.opening-session',
                    ),
                  }}
                />
              </div>
            ) : null}
            {switchHold && !launching ? null : switchFrom &&
              securing !== undefined &&
              secureRefusal &&
              !interrupted ? (
              <SwitchSecureRefusal
                secure={securing}
                attempt={switchFrom.attempt}
                refusal={secureRefusal}
                checking={interruptCheck.isFetching}
                onCheckAgain={checkInterruptAgain}
              />
            ) : switchFrom && interruptOption?.kind === 'available' && !interrupted ? (
              <SwitchConsequence
                option={interruptOption}
                attempt={switchFrom.attempt}
                agent={switchFrom.agent}
                secure={securing}
                plain={switchHasStatus}
                details={
                  <SwitchDetails option={interruptOption} notes={resolvedNotes} secure={securing} />
                }
              />
            ) : null}
            {switchFrom && successorBlocked && !switchHold && !interrupted ? (
              <div className="grid gap-2" role="status" data-switch-successor-blocked="">
                {successorGates.length > 0 ? (
                  <InlineNote tone="attention">
                    <span className="font-medium text-content-primary">
                      {t('switchAgent.dialog.successorGatesLead')}
                    </span>
                    <StartBlockerLines blockers={successorGates} links={NO_LINKS} />
                  </InlineNote>
                ) : null}
                <Typography as="p" variant="body-sm" className="text-content-primary">
                  {t('switchAgent.dialog.successorBlocked', { attempt: switchFrom.attempt })}
                </Typography>
              </div>
            ) : null}
            {!launching && option && (!switching || switchReady) ? (
              <>
                {!blocked && !checkoutHold && !startRefused ? (
                  <div ref={noteRef} tabIndex={-1} className="outline-none empty:hidden">
                    <StartNote
                      plain={successorGates.length > 0 || interrupted || otherRefusal}
                      changed={
                        change && {
                          before: change.before && defaultLabel(change.before),
                          now:
                            currentDefault && defaultLabel(currentDefault, recommendation?.reason),
                          refused: change.refused,
                        }
                      }
                      none={noDefault ? recommendation : undefined}
                      othersCanStart={othersCanStart}
                      // An agent's own limit bars show the reset; a Session's card has none.
                      spentLimit={spent && (continued ? spent : {})}
                      contextLost={fresh && recommendation?.insteadOfSession !== undefined}
                      now={now}
                      checking={switching ? interruptCheck.isFetching : check.isFetching}
                      onCheckAgain={checkAgain}
                    />
                  </div>
                ) : null}
                <div className="grid min-w-0 gap-6">
                  {sessionOptions && selection && sessionChoice ? (
                    <div className="grid min-w-0 gap-2">
                      <Typography as="p" variant="label-sm" id={sessionLabelId}>
                        {t('workflowExecution.agent.session.label')}
                      </Typography>
                      <SegmentedControl
                        className="w-full max-w-full"
                        aria-labelledby={sessionLabelId}
                        value={selection.kind === 'fresh' ? 'fresh' : 'existing'}
                        onValueChange={pickKind}
                      >
                        <SegmentedControl.Item value="fresh">
                          {t('workflowExecution.agent.session.option.fresh')}
                        </SegmentedControl.Item>
                        <SegmentedControl.Item value="existing">
                          {t('workflowExecution.agent.session.option.existing')}
                        </SegmentedControl.Item>
                      </SegmentedControl>
                    </div>
                  ) : null}
                  {sessionOptions && selection?.kind === 'reuse' ? (
                    <div className="grid min-w-0 gap-4">
                      {keptUnseen ? (
                        <Typography
                          as="p"
                          variant="body-sm"
                          className="text-content-primary"
                          role="status"
                        >
                          {sessionOptions.canStartFresh
                            ? `${t('workflowExecution.agent.session.unavailable.notOffered')} ${t('workflowExecution.agent.session.unavailable.freshInstead')}`
                            : t('workflowExecution.agent.session.unavailable.notOffered')}
                        </Typography>
                      ) : null}
                      {sessions.length > 0 ? (
                        <SessionPicker
                          sessions={sessions}
                          selectedId={selection.sessionId}
                          omitted={sessionOptions.omitted}
                          catalogue={catalogue}
                          unavailableWhy={unavailableWhy}
                          recommendedId={
                            recommended && sessionOptions.preferred.kind === 'reuse'
                              ? sessionOptions.preferred.sessionId
                              : undefined
                          }
                          limitUsedUp={(provider) => usedUpOf(provider) !== undefined}
                          onSelect={(sessionId) => pickSession({ kind: 'reuse', sessionId })}
                        />
                      ) : null}
                    </div>
                  ) : (
                    <AgentSession
                      onInteractionActiveChange={setPickerInteractionActive}
                      mode={mode}
                      dense
                      {...(switchFrom
                        ? {
                            heading: t('switchAgent.dialog.agentHeading'),
                          }
                        : sessionChoice
                          ? { heading: t('workflowExecution.agent.session.agent') }
                          : {})}
                      role={role}
                      fromSettings={chosen === undefined}
                      // A refusal does not repeat them.
                      roleAgents={option.roleAgents ?? checkedOption?.roleAgents}
                      catalogue={catalogue}
                      choice={pickerChoice}
                      modelUnassigned={modelUnassigned}
                      agentUnassigned={agentUnassigned}
                      unassignedSaid={noDefault}
                      marks={marks}
                      workMode={sameAsLaunch ? workModeTitle : undefined}
                      onChoice={choose}
                    />
                  )}
                  {/* Only the end of the wait is announced, from a region that is there before it. */}
                  {switching ? null : (
                    <p role="status" className="sr-only" data-session-availability="">
                      {canStart && waited
                        ? selection?.kind === 'reuse'
                          ? t('workflowExecution.agent.session.availableNow')
                          : t('workflowExecution.agent.session.checkout.availableNow')
                        : null}
                    </p>
                  )}
                  {switchFrom ? (
                    <Typography as="p" variant="body-sm" className="text-content-secondary">
                      {t('switchAgent.dialog.newSession')}
                    </Typography>
                  ) : null}
                </div>
              </>
            ) : null}
          </div>
        </DialogBody>
        <DialogFooter>
          <DialogDismiss
            data-initial-focus=""
            onClick={() => close(false)}
            // The interrupt runs to its end: its work is committed whatever the dialog does.
            disabled={interrupt.isPending}
          >
            {interrupted || launching ? t('common.close') : t('common.cancel')}
          </DialogDismiss>
          {switchFrom && !interrupted && interruptOption?.kind === 'available' ? (
            <Button
              variant="secondary"
              onClick={() => void commitWithoutStarting()}
              // A refused or unanswered interrupt is read again (Check again), never sent again.
              disabled={
                busy ||
                switchHold !== undefined ||
                interruptError !== undefined ||
                secureRefusal !== undefined
              }
            >
              {securing === 'set-aside'
                ? t('switchAgent.dialog.setAsideWithoutStarting')
                : securing === 'discard'
                  ? t('switchAgent.dialog.discardWithoutStarting')
                  : interruptOption.work === 'commit'
                    ? t('switchAgent.dialog.commitWithoutStarting')
                    : t('switchAgent.dialog.endWithoutStarting')}
            </Button>
          ) : null}
          {launching ? null : (
            <Button
              // Play: the agent starts (every agent start and resume has it).
              leadingIcon="circle-play"
              // It waits with the checkout or the selected Session: not a dead main action, one that
              // comes back.
              variant={
                checkoutHold ||
                switchHold ||
                (reusingSession && !continued?.available) ||
                (fresh &&
                  (catalogue.status === 'loading' ||
                    agentUnassigned ||
                    modelUnassigned ||
                    !chosenReady))
                  ? 'secondary'
                  : 'primary'
              }
              onClick={() => void submit()}
              disabled={!canStart || !switchReady || busy || successorGates.length > 0 || unsecured}
              aria-busy={busy}
            >
              {start.isPending ? copy.submitting : (switchCopy?.submit ?? copy.submit)}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The Switch's primary label names what becomes of A's work; the chosen agent is in the picker. */
function switchSubmit(
  t: TFunction,
  secure: SecureDisposition | undefined,
  withWork: boolean,
): string {
  return secure === 'set-aside'
    ? t('switchAgent.dialog.submitSetAside')
    : secure === 'discard'
      ? t('switchAgent.dialog.submitDiscard')
      : withWork
        ? t('switchAgent.dialog.submit')
        : t('switchAgent.dialog.submitNone');
}
