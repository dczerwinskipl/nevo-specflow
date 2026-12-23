import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, SegmentedControl, Typography } from '@nevo/ui';
import type { SessionReuseOption, SessionSelection } from '@nevo/specflow-contracts/workflow';
import { useTranslation } from 'react-i18next';
import { useAppServices } from '../../../app/useAppServices';
import { productIcons } from '../../../shared/product-icons';
import {
  AgentSession,
  ContinuedSession,
  restoreProviderDraft,
  startCatalogueFromProviders,
  useProviderDrafts,
  type AgentCatalogue,
  type FreshChoice,
} from '../../sessions';
import { LongDialog } from './BranchUpdateDialogs';

/** A Session of the Specification the agent may continue in, as the workspace lists it. */
export interface ResolverSessionOption {
  readonly id: string;
  readonly title: string;
  /** The agent the Session runs: continuing it keeps its provider, model and effort. */
  readonly providerId?: string | undefined;
  readonly modelId?: string | undefined;
  readonly effort?: string | undefined;
  /** The Session's state as the workspace projects it (`active`: a Turn runs in it now). */
  readonly status?: string | undefined;
  readonly lastActivityAt?: string | undefined;
}

/** Most Sessions offered to continue, as Run with agent offers: the newest ones. */
const OFFERED = 2;

/**
 * A Session as Run with agent shows one to continue (the same `ContinuedSession`): the agent it
 * runs, and when it cannot be continued now, why. A Session without an agent is not offered.
 */
function reuseOption(session: ResolverSessionOption): SessionReuseOption | undefined {
  if (!session.providerId) {
    return undefined;
  }

  const reason =
    session.status === 'active'
      ? ('session-busy' as const)
      : session.status === 'authenticationRequired'
        ? ('provider-not-ready' as const)
        : undefined;

  return {
    sessionId: session.id,
    source: 'current',
    origin: { step: '', stepTitle: '', attempt: 1 },
    available: reason === undefined,
    ...(reason ? { reason } : {}),
    launch: {
      archetype: '',
      provider: session.providerId,
      model: session.modelId ?? '',
      ...(session.effort ? { effort: session.effort } : {}),
    },
  };
}

export interface ResolveWithAgentInput {
  readonly session: SessionSelection;
  readonly provider?: string;
  readonly model?: string;
  readonly effort?: string;
}

/**
 * Resolve with agent: the same agent configuration as a new Session (provider, model, effort) and
 * the same Session choice as Run with agent: a new Session, or one of this Specification's.
 */
export function ResolveWithAgentDialog({
  open,
  specId,
  count,
  sessions,
  current,
  pending,
  refusal,
  onCancel,
  onStart,
}: {
  readonly open: boolean;
  readonly specId: string;
  readonly count: number;
  readonly sessions: readonly ResolverSessionOption[];
  /** The update's current resolver Session, offered first. */
  readonly current?: string | undefined;
  readonly pending: boolean;
  /** Why the Runtime refused the last start, in its words. */
  readonly refusal?: string | undefined;
  readonly onCancel: () => void;
  readonly onStart: (input: ResolveWithAgentInput) => void;
}) {
  const { t } = useTranslation();
  const { managedSessionsApi } = useAppServices();
  const sessionLabel = useId();
  const [session, setSession] = useState<string>('fresh');
  useEffect(() => {
    if (!open) {
      setSession('fresh');
    }
  }, [open]);
  // The current resolver first (it keeps the conversation of this update), then the newest.
  const offered = [...sessions]
    .sort((a, b) =>
      a.id === current
        ? -1
        : b.id === current
          ? 1
          : (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? ''),
    )
    .map((option) => ({ option, reuse: reuseOption(option) }))
    .filter(
      (entry): entry is { option: ResolverSessionOption; reuse: SessionReuseOption } =>
        entry.reuse !== undefined,
    )
    .slice(0, OFFERED);
  const continued = offered.find((entry) => entry.option.id === session);
  const unavailableWhy = (reuse: SessionReuseOption) =>
    reuse.reason === 'session-busy'
      ? t('workflowExecution.agent.session.unavailable.sessionBusy')
      : t('workflowExecution.agent.session.unavailable.providerNotReady');
  const [choice, setChoice] = useState<FreshChoice>({ providerId: '', modelId: '' });
  const providers = useQuery({
    queryKey: ['workflow', 'agent-providers', specId],
    queryFn: ({ signal }) => managedSessionsApi.providers({ specId }, signal),
    enabled: open,
    retry: false,
  });
  const catalogue: AgentCatalogue = providers.data
    ? {
        status: 'ready',
        catalogue: startCatalogueFromProviders(providers.data.items),
        providers: providers.data.items,
        limits: {
          queryKey: [{ specId }],
          read: (signal) => managedSessionsApi.providerLimits({ specId }, signal),
        },
      }
    : providers.isError
      ? { status: 'error' }
      : { status: 'loading' };
  // Each provider keeps the model and effort picked for it while the dialog is open.
  const providerDrafts = useProviderDrafts<FreshChoice>((remembered) =>
    catalogue.status === 'ready'
      ? restoreProviderDraft(
          remembered,
          catalogue.catalogue.providers.find((item) => item.id === remembered.providerId),
          undefined,
        )
      : remembered,
  );
  const fresh = session === 'fresh' || continued === undefined;
  const ready = fresh
    ? choice.providerId !== '' && choice.modelId !== ''
    : continued.reuse.available;

  return (
    <LongDialog
      open={open}
      onOpenChange={(next) => (!next && !pending ? onCancel() : undefined)}
      title={t('git.branchUpdate.resolveWithAgent')}
      description={t('git.branchUpdate.resolveDialogBody', { count })}
      footer={
        <>
          <Button variant="secondary" disabled={pending} onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button
            leadingIcon={productIcons.agent}
            disabled={!ready || pending}
            aria-busy={pending}
            onClick={() =>
              onStart(
                fresh
                  ? {
                      session: { kind: 'fresh' },
                      provider: choice.providerId,
                      model: choice.modelId,
                      ...(choice.effort ? { effort: choice.effort } : {}),
                    }
                  : { session: { kind: 'reuse', sessionId: continued.option.id } },
              )
            }
          >
            {t('git.branchUpdate.startAgent')}
          </Button>
        </>
      }
    >
      {/* The blocks of the dialog, as in Run with agent. */}
      <div className="grid min-w-0 gap-6">
        {offered.length > 0 ? (
          <div className="grid min-w-0 gap-2" data-branch-update-session-choice="">
            <Typography as="p" variant="label-sm" id={sessionLabel}>
              {t('workflowExecution.agent.session.label')}
            </Typography>
            <SegmentedControl
              className="w-full max-w-full"
              aria-labelledby={sessionLabel}
              value={fresh ? 'fresh' : session}
              onValueChange={setSession}
            >
              <SegmentedControl.Item value="fresh">
                {t('workflowExecution.agent.session.option.fresh')}
              </SegmentedControl.Item>
              {offered.map(({ option, reuse }) => (
                // One that cannot be continued now stays in view with why, but is not a choice.
                <SegmentedControl.Item
                  key={option.id}
                  value={option.id}
                  disabled={!reuse.available}
                >
                  {option.title}
                </SegmentedControl.Item>
              ))}
            </SegmentedControl>
            {offered
              .filter(({ reuse }) => !reuse.available)
              .map(({ option, reuse }) => (
                <Typography
                  key={option.id}
                  as="p"
                  variant="body-sm"
                  className="text-content-secondary"
                >
                  {t('workflowExecution.agent.session.unavailable.segment', {
                    session: option.title,
                    why: unavailableWhy(reuse),
                  })}
                </Typography>
              ))}
          </div>
        ) : null}
        {!fresh ? (
          <ContinuedSession
            option={continued.reuse}
            sessionTitle={continued.option.title}
            catalogue={catalogue}
            unavailable={continued.reuse.available ? undefined : unavailableWhy(continued.reuse)}
            labelled={false}
          />
        ) : (
          <AgentSession
            mode="fresh"
            {...(offered.length > 0
              ? { heading: t('workflowExecution.agent.session.agentAndModel') }
              : {})}
            role={t('git.branchUpdate.agentLegend')}
            launch={undefined}
            catalogue={catalogue}
            choice={choice}
            agentUnassigned={choice.providerId === ''}
            onChoice={(next) => setChoice(providerDrafts.select(choice, next))}
          />
        )}
        {refusal ? (
          <p className="text-status-danger" role="alert">
            {refusal}
          </p>
        ) : null}
      </div>
    </LongDialog>
  );
}
