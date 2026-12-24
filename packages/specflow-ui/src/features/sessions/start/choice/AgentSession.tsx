import { useId, type Ref } from 'react';
import { Link, useRouter } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Icon, Typography, cn } from '@nevo/ui';
import { workModeFor, type ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import type { AgentLaunch, SessionReuseOption } from '@nevo/specflow-contracts/workflow';
import { SessionProviderIcon } from '../../shared/SessionProviderIcon';
import type { ProviderLimitsSource } from '../../limits/useProviderLimits';
import { agentCanStart, type StartCatalogue } from '../catalogue/startCatalogue';
import type { AgentMark } from '../fields/AgentPicker';
import { AgentConfiguration } from '../fields/AgentConfiguration';
import { offeredEffort } from './providerDraft';
import { agentDisplayName } from '../../../../shared/agents/agentDisplayName';
import { productIcons } from '../../../../shared/product-icons';

/** How a fresh Session's agent is shown: the Runtime's catalogue, or why there is none. */
export type AgentCatalogue =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | {
      readonly status: 'ready';
      readonly catalogue: StartCatalogue;
      readonly providers: readonly ProviderDescriptor[];
      /** Where the picker reads the providers' account limits for this start; none shows none. */
      readonly limits?: ProviderLimitsSource;
    };

/** What the owner picked for a fresh Session: the provider, its model and the model's effort. */
export interface FreshChoice {
  readonly providerId: string;
  readonly modelId: string;
  readonly effort?: string;
}

/** A new Session's agent: chosen (from the role's settings or by the owner), or not yet. */
export type SessionMode = 'fresh' | 'not-chosen';

/** A link to the Session where a router exists (the dialog is also shown without one). */
export function SessionLink({
  sessionId,
  title,
  className,
}: {
  readonly sessionId: string;
  readonly title: string;
  /** Layout of the link in its line (a history action keeps its 24px target). */
  readonly className?: string;
}) {
  const router = useRouter({ warn: false });
  if (!router) {
    return <span className={cn('text-content-primary', className)}>{title}</span>;
  }

  return (
    <Link
      to="/sessions/$sessionId"
      params={{ sessionId }}
      search={{ collection: 'current' }}
      className={cn('text-content-link underline-offset-2 hover:underline', className)}
    >
      {title}
    </Link>
  );
}

/**
 * A Session the attempt would continue (ADR 0030), concretely: the agent it runs (its provider, model
 * and effort), the Session itself (its title, a link while it exists) and what continuing it keeps;
 * when it cannot be continued now, why, and never another Session in its place.
 */
export function ContinuedSession({
  option,
  sessionTitle,
  catalogue,
  unavailable,
  labelled = true,
}: {
  readonly option: SessionReuseOption;
  readonly sessionTitle: string | undefined;
  readonly catalogue: AgentCatalogue;
  /** Why it cannot be continued now, in the owner's words; absent while it can. */
  readonly unavailable?: string | undefined;
  /** The section names itself ("Session"); not under the dialog's own Session choice. */
  readonly labelled?: boolean;
}) {
  const { t } = useTranslation();
  const { launch, sessionId, origin } = option;
  const gone = option.reason === 'session-missing';
  // The Session's own title; else the attempt that worked in it last ("Implementation · attempt 2").
  const title =
    sessionTitle ??
    (origin.stepTitle
      ? t('workflowExecution.agent.session.originTitle', {
          step: origin.stepTitle,
          attempt: origin.attempt,
        })
      : t('workflowExecution.agent.session.earlier'));
  const provider =
    catalogue.status === 'ready'
      ? catalogue.providers.find((candidate) => candidate.providerId === launch.provider)
      : undefined;
  const providerTitle = provider?.title ?? agentDisplayName({ provider: launch.provider });
  const model =
    provider?.models.find((candidate) => candidate.modelId === launch.model)?.title ?? launch.model;
  const modelLine = [model, launch.effort, unavailable ? undefined : option.workMode?.title]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="grid gap-2">
      {labelled ? (
        <Typography as="p" variant="label-sm">
          {t('workflowExecution.agent.session.label')}
        </Typography>
      ) : null}
      <div className="flex min-w-0 items-center gap-3">
        <SessionProviderIcon providerId={launch.provider} />
        <div className="grid min-w-0">
          <Typography as="p" variant="body-md" className="text-content-primary">
            {providerTitle}
          </Typography>
          {modelLine ? (
            <Typography as="p" variant="body-sm" className="text-content-secondary">
              {modelLine}
            </Typography>
          ) : null}
        </div>
      </div>
      <p className="flex min-w-0 items-center gap-2 text-body-sm">
        <Icon
          name={productIcons.session.item}
          size="sm"
          className="shrink-0 text-content-secondary"
        />
        {gone ? (
          <span className="min-w-0 text-content-muted line-through [overflow-wrap:anywhere]">
            {title}
          </span>
        ) : (
          <SessionLink
            sessionId={sessionId}
            title={title}
            className="min-w-0 [overflow-wrap:anywhere]"
          />
        )}
      </p>
      {unavailable ? (
        <Typography as="p" variant="body-sm" className="text-content-primary" role="status">
          {unavailable}
        </Typography>
      ) : null}
    </div>
  );
}

/**
 * A new Session's agent in the dialog: the shared start configuration, preselected from the
 * agent role's settings, or an explicit indication that no agent and model are chosen yet.
 */
export function AgentSession({
  mode,
  heading,
  labelledBy,
  sideBySide,
  dense,
  role,
  fromSettings = false,
  roleAgents,
  catalogue,
  choice,
  modelUnassigned = false,
  agentUnassigned = false,
  unassignedSaid = false,
  marks,
  workMode,
  onChoice,
  modelTriggerRef,
  effortTriggerRef,
  onInteractionActiveChange,
}: {
  readonly mode: SessionMode;
  readonly onInteractionActiveChange?: (active: boolean) => void;
  /** The section's name; "New session" by default (the dialog's Session choice names it). */
  readonly heading?: string;
  /** The id of a heading the caller already shows; the section then adds none of its own. */
  readonly labelledBy?: string;
  /** A wide form (Create) may put the agents side by side. */
  readonly sideBySide?: boolean;
  /** A dialog: the agent cards take less space. */
  readonly dense?: boolean;
  readonly role: string;
  /** The choice is the one of the role's settings, not the owner's own. */
  readonly fromSettings?: boolean;
  /**
   * The role's agents: a provider picked by hand starts with the model and effort the role names for
   * it, when the provider offers them; else with the provider's first model.
   */
  readonly roleAgents?: readonly AgentLaunch[] | undefined;
  readonly catalogue: AgentCatalogue;
  readonly choice: FreshChoice;
  /**
   * The role's settings name no model the chosen provider offers: the picker asks for one ("Choose a
   * model") and says why; the configured id is never shown.
   */
  readonly modelUnassigned?: boolean;
  /**
   * The role's settings name no agent: nothing is preselected and the owner picks the agent and
   * its model for this start.
   */
  readonly agentUnassigned?: boolean;
  /** The caller says why no agent is selected, so the section does not. */
  readonly unassignedSaid?: boolean;
  /** What is said at single agents (`AgentPicker`). */
  readonly marks?: ReadonlyMap<string, AgentMark>;
  /**
   * The work mode the Runtime named for this choice. Absent: the one it will use (`workModeFor`, the
   * rule the start itself applies), so the card names the mode of every choice.
   */
  readonly workMode?: string | undefined;
  readonly onChoice: (choice: FreshChoice) => void;
  /** Optional targets for caller-owned validation guidance. */
  readonly modelTriggerRef?: Ref<HTMLButtonElement>;
  readonly effortTriggerRef?: Ref<HTMLButtonElement>;
}) {
  const { t } = useTranslation();
  const ownLabelId = useId();
  const labelId = labelledBy ?? ownLabelId;

  const ready = catalogue.status === 'ready' ? catalogue : undefined;
  const provider = ready?.providers.find((candidate) => candidate.providerId === choice.providerId);
  const modeTitle =
    workMode ??
    (ready &&
    provider &&
    agentCanStart(ready.catalogue, choice.providerId) &&
    (choice.modelId || provider.models.length === 0)
      ? workModeFor(provider, choice.modelId)?.title
      : undefined);
  // The catalogue could not be read: the ids as recorded, through the shared formatter.
  const agentLine = agentDisplayName({
    provider: choice.providerId,
    model: choice.modelId,
    effort: choice.effort,
  });

  return (
    <div className="grid gap-2">
      {labelledBy ? null : (
        <Typography as="p" variant="label-sm" id={labelId}>
          {heading ?? t('workflowExecution.agent.session.newSession')}
        </Typography>
      )}
      {mode === 'not-chosen' ? (
        <p className="flex items-center gap-2 text-body-md text-content-muted">
          <span className="inline-flex size-4 rounded-full border border-dashed border-border-strong" />
          {t('workflowExecution.agent.session.notChosen')}
        </p>
      ) : (
        <div className="grid min-w-0 gap-3">
          {ready ? (
            <>
              <AgentConfiguration
                onInteractionActiveChange={onInteractionActiveChange}
                catalogue={ready.catalogue}
                providerId={choice.providerId}
                labelledBy={labelId}
                sideBySide={sideBySide}
                dense={dense}
                limits={ready.limits}
                marks={marks}
                onSelect={(providerId) => {
                  const next = ready.providers.find(
                    (candidate) => candidate.providerId === providerId,
                  );
                  const own = roleAgents?.find((agent) => agent.provider === providerId);
                  const model = next?.models.find(({ modelId }) => modelId === own?.model);
                  const effort = model && offeredEffort(own?.effort, model.efforts);
                  onChoice({
                    providerId,
                    modelId: model?.modelId ?? next?.models[0]?.modelId ?? '',
                    ...(effort ? { effort } : {}),
                  });
                }}
                settings={
                  provider
                    ? {
                        modelTriggerRef,
                        effortTriggerRef,
                        models:
                          ready.catalogue.providers.find((item) => item.id === choice.providerId)
                            ?.models ?? [],
                        modelId: choice.modelId,
                        effort: choice.effort,
                        // No start command carries a mode: the Runtime decides it, so it is said,
                        // not offered.
                        mode: { kind: 'fixed', title: modeTitle },
                        ...(modelUnassigned
                          ? { placeholder: t('workflowExecution.agent.session.chooseModel') }
                          : {}),
                        onModelChange: (modelId) => {
                          const offered =
                            provider.models.find((model) => model.modelId === modelId)?.efforts ??
                            [];
                          const kept = offeredEffort(choice.effort, offered);
                          onChoice({
                            providerId: choice.providerId,
                            modelId,
                            ...(kept ? { effort: kept } : {}),
                          });
                        },
                        onEffortChange: (effort) => {
                          onChoice({
                            providerId: choice.providerId,
                            modelId: choice.modelId,
                            ...(effort ? { effort } : {}),
                          });
                        },
                      }
                    : undefined
                }
              />
            </>
          ) : catalogue.status === 'loading' ? (
            <Typography as="p" variant="body-sm" className="text-content-secondary" role="status">
              {t('workflowExecution.agent.session.loadingAgents')}
            </Typography>
          ) : (
            <Typography as="p" variant="body-sm" className="text-content-secondary">
              {agentUnassigned || modelUnassigned
                ? t('workflowExecution.agent.session.catalogueFailedUnassigned', { role })
                : fromSettings
                  ? t('workflowExecution.agent.session.catalogueFailed', { agent: agentLine, role })
                  : t('workflowExecution.agent.session.catalogueFailedChosen', {
                      agent: agentLine,
                    })}
            </Typography>
          )}
          {agentUnassigned && !unassignedSaid && ready ? (
            <Typography as="p" variant="body-sm" className="text-content-primary" role="status">
              {t('workflowExecution.agent.session.agentUnassigned', { role })}
            </Typography>
          ) : null}
          {modelUnassigned && provider ? (
            <Typography as="p" variant="body-sm" className="text-content-primary" role="status">
              {t('workflowExecution.agent.session.modelUnassigned', {
                role,
                provider: provider.title,
              })}
            </Typography>
          ) : null}
        </div>
      )}
    </div>
  );
}
