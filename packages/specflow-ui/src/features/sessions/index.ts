/** Public API of the sessions feature: the only module other features may import. */
export { useRequestSessionRecovery, useSessionReturn } from './SessionStateProvider';
export { SessionRecoveryNotice } from './recovery/SessionRecoveryNotice';
export { SessionProviderIcon } from './shared/SessionProviderIcon';
export { sessionTitleOf } from './shared/agentStepTitle';
export { artifactPagePath } from './managed/artifacts/html/htmlActions';
// An owner's message quoted outside its Session (the history, messages the agent never got).
export { plainMessageText } from './managed/artifacts/answer/answerMessage';
export { createManagedSessionsApi, type ManagedSessionsApi } from './managed/api';
export { SessionReadyEmptyState } from './managed/empty/SessionReadyEmptyState';
export { SessionNamingStatus } from './managed/naming/SessionNamingStatus';
// Starting a Session (full-session.md "Starting a Session"): the start screen, the provider-neutral
// catalogue and choice model, and the labelled agent fields that Create with an agent shares with
// the start form.
export { startCatalogueFromDemo } from './start/catalogue/fromDemoCatalogue';
export {
  initialAgentChoice,
  restoreAgentChoice,
  providerDefaultEffort,
  selectProvider,
  type AgentChoice,
} from './start/choice/agentChoice';
export {
  offeredEffort,
  restoreProviderDraft,
  roleChoice,
  roleProvider,
} from './start/choice/providerDraft';
export { useProviderDrafts } from './start/choice/useProviderDrafts';
export { useAuthOwner } from './managed/useAuthOwner';
export { forgetStartedSessions } from './start/handoff/startedSession';
export { chosenSessionName, type SessionNameChoice } from './start/choice/sessionName';
export type { SentStart } from './start/handoff/startedSession';
export type { ContextFact, ContextSpecification } from './managed/context/sessionContextTypes';
export { SessionStartScreen } from './start/screen/SessionStartScreen';
export type { SessionStartSource } from './start/source/sessionStartSource';
// A Specification's New Session (full-session.md "Starting a Session"): the project Runtime's start
// source, the association a start establishes, its gating and the refresh after this UI's own
// Session command.
export { startedAssociation, useManagedStartSource } from './start/source/useManagedStartSource';
export { startRouteRefusal, startSessionOffered } from './associations/startSessionGate';
export { invalidateSpecificationSessions } from './associations/queries';
// The Task screen's Sessions (the Sessions of one Task, on the Sessions list's row).
export { TaskSessionsSection } from './list/TaskSessionsSection';
// A step run by an agent (workflow-execution.md "Run with agent"): the start screen's agent tiles
// and the Composer's model picker, over the Runtime's provider catalogue.
export { AgentPicker, type AgentMark } from './start/fields/AgentPicker';
export { AgentConfiguration } from './start/fields/AgentConfiguration';
// A provider limit's reset time, as the limits say it ("14:30", "Sun 09:00").
export {
  formatResetTime,
  limitFillStyle,
  LimitResetTime,
  limitWindowName,
} from './limits/limitPresentation';
// What stopped an agent at a provider limit, and when that limit resets ("Limit resets at 2:20 PM.").
export { limitResetText, limitUntilTime, providerLimitText } from './limits/limitStop';
export { LimitCheck } from './limits/LimitCheck';
export {
  providerLimitsSource,
  useProviderLimitsState,
  type ProviderLimitsSource,
  type ProviderLimitsState,
} from './limits/useProviderLimits';
// Whether a provider's limit is used up now, by the picker's window rule (Switch agent's primary).
export { selectLimitWindows, type LimitsReading } from './limits/limitWindows';
export { ModelEffortPicker } from './managed/ModelEffortPicker';
export { startCatalogueFromProviders } from './start/catalogue/fromProviderDescriptors';
export { withStoppedProviders } from './start/catalogue/stoppedProviders';
export { holdRefetchInterval, useHoldEnd } from './start/catalogue/useHoldEnd';
// The provider catalogue as titles ("Claude Code", "Opus 4.7"), for every screen that names an agent.
export {
  catalogueModelTitle,
  useAgentCatalogue,
  useAgentProviders,
} from './start/catalogue/agentCatalogue';
// The agent of a new Session and a continued Session, as every start dialog shows them (Run with
// agent, Create with an agent, Resolve with agent).
export {
  AgentSession,
  ContinuedSession,
  SessionLink,
  type AgentCatalogue,
  type FreshChoice,
  type SessionMode,
} from './start/choice/AgentSession';
export { useKeptDefault } from './start/choice/useKeptDefault';
export {
  agentCanStart,
  startableAgents,
  type StartCatalogue,
} from './start/catalogue/startCatalogue';
// Which agents can start and how to fix those that cannot (the Session start screen's diagnosis),
// also shown by Create with an agent.
export { AgentAvailabilityNote } from './start/diagnostics/AgentAvailabilityNote';
export { AgentDiagnosisPanel } from './start/diagnostics/AgentDiagnosisPanel';
export {
  agentAvailability,
  diagnosable,
  recheckCanHelp,
} from './start/diagnostics/agentAvailability';
export { agentStatusText } from './start/diagnostics/agentStatus';
// The Session screen's extension point for notices about the workflow step a Session was made for
// (full-session.md "Composer"): the workflow's owner contributes them.
export {
  sessionWorkflowNotices,
  type ComposerBusyReason,
  type SessionWorkflowContextSectionProps,
  type SessionWorkflowHistoryContext,
  type SessionWorkflowNoticeContext,
  type SessionWorkflowNoticeContribution,
} from './extensions/sessionWorkflowNotices';
/** Building blocks of a Session Context section a workflow contributes (`ContextSection`). */
export {
  ContextNote,
  ContextSection,
  ContextSkeletonRows,
} from './managed/context/ContextSectionFrame';
export { ContextNavigationRow } from './managed/context/ContextNavigationRow';
/** The card of what the owner has to answer above the Composer. */
export { InteractionCard } from './managed/InteractionCard';
/** Why a Turn that did not complete ended, as the Session's conversation words it. */
export { outcomeCause } from './managed/outcomeReason';
