import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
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
} from '@nevo/ui';
import { useAppServices } from '../../../../app/useAppServices';
import {
  AgentSession,
  holdRefetchInterval,
  restoreProviderDraft,
  startCatalogueFromProviders,
  useHoldEnd,
  useProviderDrafts,
  type AgentCatalogue,
  type FreshChoice,
} from '../../../sessions';
import { focusInitial } from '../focusInitial';
import { StartFailure } from './StartFailure';

/**
 * Which agent carries out a decision, when nobody but the owner can say: the agent choice of every
 * other start (its provider, model and effort).
 */
export function RunDecisionDialog({
  specId,
  title,
  pending,
  error,
  onStart,
  onClose,
}: {
  readonly specId: string;
  /** The request whose decision is carried out; undefined: closed. */
  readonly title: string | undefined;
  readonly pending: boolean;
  readonly error: Error | null;
  readonly onStart: (agent: {
    readonly provider: string;
    readonly model?: string;
    readonly effort?: string;
  }) => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const { managedSessionsApi } = useAppServices();
  const open = title !== undefined;
  const [choice, setChoice] = useState<FreshChoice>({ providerId: '', modelId: '' });
  const providers = useQuery({
    queryKey: ['workflow', 'agent-providers', specId],
    queryFn: ({ signal }) => managedSessionsApi.providers({ specId }, signal),
    enabled: open,
    retry: false,
    refetchInterval: ({ state }) => holdRefetchInterval(state.data?.items),
  });
  useHoldEnd(providers.data?.items, providers.refetch);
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
  const drafts = useProviderDrafts<FreshChoice>((remembered) =>
    catalogue.status === 'ready'
      ? restoreProviderDraft(
          remembered,
          catalogue.catalogue.providers.find((item) => item.id === remembered.providerId),
          undefined,
        )
      : remembered,
  );
  const chosen =
    catalogue.status === 'ready'
      ? catalogue.providers.find((provider) => provider.providerId === choice.providerId)
      : undefined;
  // A provider that lists no models runs its own default.
  const ready = chosen !== undefined && (choice.modelId !== '' || chosen.models.length === 0);

  return (
    <Dialog open={open} onOpenChange={(next) => (!next && !pending ? onClose() : undefined)}>
      <DialogContent closeLabel={t('common.close')} onOpenAutoFocus={focusInitial}>
        <DialogHeader>
          <DialogTitle data-initial-focus="" tabIndex={-1} className="outline-none">
            {t('workflowExecution.agent.submit')}
          </DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">{title}</DialogDescription>
        </DialogHeader>
        <DialogBody className="-mx-1.5 px-1.5">
          <div className="grid min-w-0 gap-4">
            {error ? <StartFailure inDialog error={error} specId={specId} /> : null}
            <AgentSession
              mode="fresh"
              dense
              heading={t('workflowExecution.agent.session.agent')}
              role={t('workflowExecution.agent.roleFallback')}
              catalogue={catalogue}
              choice={choice}
              onChoice={(next) => setChoice(drafts.select(choice, next))}
            />
          </div>
        </DialogBody>
        <DialogFooter>
          <DialogDismiss disabled={pending} onClick={onClose}>
            {t('common.cancel')}
          </DialogDismiss>
          <Button
            variant={ready ? 'primary' : 'secondary'}
            leadingIcon="circle-play"
            disabled={!ready || pending}
            aria-busy={pending}
            onClick={() =>
              onStart({
                provider: choice.providerId,
                ...(choice.modelId ? { model: choice.modelId } : {}),
                ...(choice.effort ? { effort: choice.effort } : {}),
              })
            }
          >
            {pending
              ? t('workflowExecution.agent.submitting')
              : t('workflowExecution.agent.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
