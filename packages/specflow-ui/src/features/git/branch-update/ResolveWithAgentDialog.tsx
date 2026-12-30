import { useEffect, useState } from 'react';
import { focusManager, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  DialogDismiss,
  InlineNote,
  RadioGroup,
  RadioGroupOption,
  SegmentedControl,
  Typography,
} from '@nevo/ui';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import type { SessionReuseOption, SessionSelection } from '@nevo/specflow-contracts/workflow';
import { useTranslation } from 'react-i18next';
import { useAppServices } from '../../../app/useAppServices';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { productIcons } from '../../../shared/product-icons';
import {
  AgentSession,
  ContinuedSession,
  holdRefetchInterval,
  limitResetText,
  providerLimitsSource,
  restoreProviderDraft,
  startCatalogueFromProviders,
  useHoldEnd,
  useProviderDrafts,
  type AgentCatalogue,
  type FreshChoice,
} from '../../sessions';
import { invalidateSpecificationWorkspace } from '../../specs/read-model';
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
function reuseOption(
  session: ResolverSessionOption,
  providers: readonly ProviderDescriptor[] | undefined,
): SessionReuseOption | undefined {
  if (!session.providerId) {
    return undefined;
  }

  const held = providers?.find(
    (provider) => provider.providerId === session.providerId && provider.readiness === 'ready',
  )?.startHeld;
  const reason =
    session.status === 'active'
      ? ('session-busy' as const)
      : session.status === 'authenticationRequired' || held
        ? ('provider-not-ready' as const)
        : undefined;

  return {
    sessionId: session.id,
    source: 'current',
    origin: { step: '', stepTitle: '', attempt: 1, at: session.lastActivityAt ?? '' },
    available: reason === undefined,
    ...(reason ? { reason } : {}),
    ...(reason === 'provider-not-ready' && held
      ? {
          cause: held.cause ?? ('agent-unavailable' as const),
          ...(held.until ? { until: held.until } : {}),
        }
      : {}),
    launch: {
      archetype: '',
      provider: session.providerId,
      model: session.modelId ?? '',
      ...(session.effort ? { effort: session.effort } : {}),
    },
  };
}

/** A Session to continue, with whether it can be continued now. */
interface OfferedSession {
  readonly option: ResolverSessionOption;
  readonly reuse: SessionReuseOption;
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
  onCloseAutoFocus,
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
  readonly onCloseAutoFocus?: ((event: Event) => void) | undefined;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const { managedSessionsApi } = useAppServices();
  // The Session chosen to continue, as it was when chosen; none: a new Session.
  const [picked, setPicked] = useState<OfferedSession>();
  useEffect(() => {
    if (!open) {
      setPicked(undefined);
    }
  }, [open]);
  // Whether a Session can be continued changes elsewhere (a Turn started in another tab): read when
  // the dialog opens and when the owner comes back to it. The Runtime decides at the start itself.
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!open) {
      return;
    }

    const read = () => void invalidateSpecificationWorkspace(queryClient, specId);
    read();

    return focusManager.subscribe((focused) => {
      if (focused) {
        read();
      }
    });
  }, [open, queryClient, specId]);
  const providers = useQuery({
    queryKey: ['workflow', 'agent-providers', specId],
    queryFn: ({ signal }) => managedSessionsApi.providers({ specId }, signal),
    enabled: open,
    retry: false,
    refetchInterval: ({ state }) => holdRefetchInterval(state.data?.items),
  });
  useHoldEnd(providers.data?.items, providers.refetch);
  // The current resolver first (it keeps the conversation of this update), then the newest.
  const known = [...sessions]
    .sort((a, b) =>
      a.id === current
        ? -1
        : b.id === current
          ? 1
          : (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? ''),
    )
    .map((option) => ({ option, reuse: reuseOption(option, providers.data?.items) }))
    .filter((entry): entry is OfferedSession => entry.reuse !== undefined);
  const newest = known.slice(0, OFFERED);
  const continuable = newest.filter(({ reuse }) => reuse.available);
  // The owner's choice stays the choice: when that Session can no longer be continued, or is gone,
  // the dialog says so and cannot start; it never moves to another Session or to a new one.
  const continued: OfferedSession | undefined =
    picked &&
    (known.find(({ option }) => option.id === picked.option.id) ?? {
      option: picked.option,
      reuse: { ...picked.reuse, available: false, reason: 'session-missing' },
    });
  // The choice stays in the list also when newer Sessions would take its place.
  const offered =
    continued && !newest.some(({ option }) => option.id === continued.option.id)
      ? [...newest, continued]
      : newest;
  // The dialog reads the Sessions when it opens and on focus only, so it promises no wait.
  const unavailableWhy = ({ reason, cause, until }: SessionReuseOption) =>
    reason === 'session-missing'
      ? t('workflowExecution.agent.session.gone')
      : reason === 'session-busy'
        ? t('workflowExecution.agent.session.unavailable.sessionBusy')
        : cause === 'provider-limit'
          ? [`${t('create.provider.limitReached')}.`, limitResetText(t, until, i18n.language, now)]
              .filter(Boolean)
              .join(' ')
          : cause === 'agent-unavailable'
            ? `${t('create.provider.unavailableNow')}.`
            : t('workflowExecution.agent.session.unavailable.providerNotReady');
  const [choice, setChoice] = useState<FreshChoice>({ providerId: '', modelId: '' });
  const catalogue: AgentCatalogue = providers.data
    ? {
        status: 'ready',
        catalogue: startCatalogueFromProviders(providers.data.items),
        providers: providers.data.items,
        limits: providerLimitsSource(managedSessionsApi, specId),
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
  const fresh = continued === undefined;
  const ready = fresh
    ? choice.providerId !== '' && choice.modelId !== ''
    : continued.reuse.available;

  return (
    <LongDialog
      open={open}
      onOpenChange={(next) => (!next && !pending ? onCancel() : undefined)}
      onCloseAutoFocus={onCloseAutoFocus}
      title={t('git.branchUpdate.resolveWithAgent')}
      description={t('git.branchUpdate.resolveDialogBody', { count })}
      footer={
        <>
          <DialogDismiss disabled={pending} onClick={onCancel}>
            {t('common.cancel')}
          </DialogDismiss>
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
      <div className="grid min-w-0 gap-4">
        {refusal ? (
          <InlineNote tone="danger" role="alert">
            {refusal}
          </InlineNote>
        ) : null}
        {offered.length > 0 ? (
          <div className="grid min-w-0 gap-2" data-branch-update-session-choice="">
            {/* Which kind of Session; the names of the existing ones are said under it. */}
            <SegmentedControl
              className="w-full max-w-full"
              aria-label={t('workflowExecution.agent.session.label')}
              value={fresh ? 'fresh' : 'existing'}
              onValueChange={(value) =>
                setPicked(value === 'existing' ? (continued ?? continuable[0]) : undefined)
              }
            >
              <SegmentedControl.Item value="fresh">
                {t('workflowExecution.agent.session.option.fresh')}
              </SegmentedControl.Item>
              <SegmentedControl.Item value="existing" disabled={fresh && continuable.length === 0}>
                {t('workflowExecution.agent.session.option.existing')}
              </SegmentedControl.Item>
            </SegmentedControl>
            {fresh && continuable.length === 0
              ? offered.map(({ option, reuse }) => (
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
                ))
              : null}
          </div>
        ) : null}
        {!fresh && offered.length > 1 ? (
          <RadioGroup
            aria-label={t('workflowExecution.agent.session.option.existing')}
            value={continued.option.id}
            onValueChange={(id) => setPicked(offered.find(({ option }) => option.id === id))}
          >
            {offered.map(({ option, reuse }) => (
              // One that cannot be continued now stays in view with why (the chosen one says it below).
              <RadioGroupOption
                key={option.id}
                value={option.id}
                disabled={!reuse.available}
                label={option.title}
                {...(reuse.available || option.id === continued.option.id
                  ? {}
                  : { description: unavailableWhy(reuse) })}
              />
            ))}
          </RadioGroup>
        ) : null}
        {!fresh ? (
          <ContinuedSession
            option={continued.reuse}
            sessionTitle={continued.option.title}
            catalogue={catalogue}
            // While this dialog's own start is sent, its Turn is not a reason against it.
            unavailable={
              continued.reuse.available || pending ? undefined : unavailableWhy(continued.reuse)
            }
            labelled={false}
          />
        ) : (
          <AgentSession
            mode="fresh"
            dense
            heading={t('workflowExecution.agent.session.agent')}
            role={t('git.branchUpdate.agentLegend')}
            catalogue={catalogue}
            choice={choice}
            agentUnassigned={choice.providerId === ''}
            onChoice={(next) => setChoice(providerDrafts.select(choice, next))}
          />
        )}
      </div>
    </LongDialog>
  );
}
