import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, SegmentedControl, Typography } from '@nevo/ui';
import type { SessionSelection } from '@nevo/specflow-contracts/workflow';
import { useTranslation } from 'react-i18next';
import { useAppServices } from '../../../app/useAppServices';
import { productIcons } from '../../../shared/product-icons';
import { startCatalogueFromProviders } from '../../sessions';
import { AgentSession, type AgentCatalogue, type FreshChoice } from '../../tasks';
import { LongDialog } from './BranchUpdateDialogs';

/** A Session of the Specification the agent may continue in. */
export interface ResolverSessionOption {
  readonly id: string;
  readonly title: string;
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
  pending,
  refusal,
  onCancel,
  onStart,
}: {
  readonly open: boolean;
  readonly specId: string;
  readonly count: number;
  readonly sessions: readonly ResolverSessionOption[];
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
      }
    : providers.isError
      ? { status: 'error' }
      : { status: 'loading' };
  const fresh = session === 'fresh';
  const ready = fresh ? choice.providerId !== '' && choice.modelId !== '' : true;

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
                  : { session: { kind: 'reuse', sessionId: session } },
              )
            }
          >
            {t('git.branchUpdate.startAgent')}
          </Button>
        </>
      }
    >
      {sessions.length > 0 ? (
        <div className="grid min-w-0 gap-2" data-branch-update-session-choice="">
          <Typography as="p" variant="label-sm" id={sessionLabel}>
            {t('workflowExecution.agent.session.label')}
          </Typography>
          <SegmentedControl
            className="w-full max-w-full"
            aria-labelledby={sessionLabel}
            value={session}
            onValueChange={setSession}
          >
            <SegmentedControl.Item value="fresh">
              {t('workflowExecution.agent.session.option.fresh')}
            </SegmentedControl.Item>
            {sessions.map((option) => (
              <SegmentedControl.Item key={option.id} value={option.id}>
                {option.title}
              </SegmentedControl.Item>
            ))}
          </SegmentedControl>
        </div>
      ) : null}
      {fresh ? (
        <AgentSession
          mode="fresh"
          role={t('git.branchUpdate.agentLegend')}
          launch={undefined}
          catalogue={catalogue}
          choice={choice}
          agentUnassigned={choice.providerId === ''}
          preselected={false}
          onChoice={setChoice}
        />
      ) : (
        <p className="text-content-secondary">{t('git.branchUpdate.reuseSessionHint')}</p>
      )}
      {refusal ? (
        <p className="text-status-danger" role="alert">
          {refusal}
        </p>
      ) : null}
    </LongDialog>
  );
}
