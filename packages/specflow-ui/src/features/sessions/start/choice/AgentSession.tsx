import { useId, useState, type Ref } from 'react';
import { Link, useRouter } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Icon, Typography, cn } from '@nevo/ui';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import type { AgentLaunch, SessionReuseOption } from '@nevo/specflow-contracts/workflow';
import { SessionProviderIcon } from '../../shared/SessionProviderIcon';
import type { ProviderLimitsSource } from '../../limits/useProviderLimits';
import type { StartCatalogue } from '../catalogue/startCatalogue';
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
  const modelLine = [model, launch.effort].filter(Boolean).join(' · ');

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
      ) : (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {t('workflowExecution.agent.session.keepsHistory')}
        </Typography>
      )}
      {option.workMode && !unavailable ? (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {t('workflowExecution.agent.session.workMode', { mode: option.workMode.title })}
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
  role,
  launch,
  catalogue,
  choice,
  modelUnassigned = false,
  agentUnassigned = false,
  workMode,
  preselected = true,
  onChoice,
  modelTriggerRef,
  effortTriggerRef,
  onInteractionActiveChange,
}: {
  readonly mode: SessionMode;
  readonly onInteractionActiveChange?: (active: boolean) => void;
  /** The section's name; "New session" by default (the dialog's Session choice names it). */
  readonly heading?: string;
  readonly role: string;
  readonly launch: AgentLaunch | undefined;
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
  /** The work mode the Session of this choice runs in (the Runtime's `workMode` title). */
  readonly workMode?: string | undefined;
  /**
   * The choice starts as the agent role's settings (Run with agent). False where no settings
   * preselect it (Create before the Specification exists): "Preselected from …" is never said.
   */
  readonly preselected?: boolean;
  readonly onChoice: (choice: FreshChoice) => void;
  /** Optional targets for caller-owned validation guidance. */
  readonly modelTriggerRef?: Ref<HTMLButtonElement>;
  readonly effortTriggerRef?: Ref<HTMLButtonElement>;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  /** The owner picked the agent or model in this dialog: the choice is no longer the settings'. */
  const [ownChoice, setOwnChoice] = useState(false);

  const ready = catalogue.status === 'ready' ? catalogue : undefined;
  const provider = ready?.providers.find((candidate) => candidate.providerId === choice.providerId);
  // The catalogue could not be read: the ids as recorded, through the shared formatter.
  const agentLine = agentDisplayName({
    provider: launch?.provider,
    model: launch?.model,
    effort: launch?.effort,
  });

  return (
    <div className="grid gap-3">
      <Typography as="p" variant="label-sm" id={labelId}>
        {heading ?? t('workflowExecution.agent.session.newSession')}
      </Typography>
      {mode === 'not-chosen' ? (
        <p className="flex items-center gap-2 text-body-md text-content-muted">
          <span className="inline-flex size-4 rounded-full border border-dashed border-border-strong" />
          {t('workflowExecution.agent.session.notChosen')}
        </p>
      ) : (
        <>
          {ready ? (
            <>
              <AgentConfiguration
                onInteractionActiveChange={onInteractionActiveChange}
                catalogue={ready.catalogue}
                providerId={choice.providerId}
                labelledBy={labelId}
                limits={ready.limits}
                onSelect={(providerId) => {
                  setOwnChoice(true);
                  const next = ready.providers.find(
                    (candidate) => candidate.providerId === providerId,
                  );
                  onChoice({ providerId, modelId: next?.models[0]?.modelId ?? '' });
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
                        ...(modelUnassigned
                          ? { placeholder: t('workflowExecution.agent.session.chooseModel') }
                          : {}),
                        onModelChange: (modelId) => {
                          setOwnChoice(true);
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
                          setOwnChoice(true);
                          onChoice({
                            providerId: choice.providerId,
                            modelId: choice.modelId,
                            ...(effort ? { effort } : {}),
                          });
                        },
                      }
                    : undefined
                }
                workMode={
                  workMode ? (
                    <Typography as="p" variant="body-sm" className="text-content-secondary">
                      {t('workflowExecution.agent.session.workMode', { mode: workMode })}
                    </Typography>
                  ) : undefined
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
                : t('workflowExecution.agent.session.catalogueFailed', { agent: agentLine, role })}
            </Typography>
          )}
          {agentUnassigned && ready ? (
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
          {/* "Preselected from the … settings" only while the choice is still the settings' one:
              once the owner picks the agent or model, it is theirs. */}
          {ready && preselected && !modelUnassigned && !ownChoice ? (
            <Typography as="p" variant="body-sm" className="text-content-secondary">
              {t('workflowExecution.agent.session.preselected', { role })}
            </Typography>
          ) : null}
        </>
      )}
    </div>
  );
}
