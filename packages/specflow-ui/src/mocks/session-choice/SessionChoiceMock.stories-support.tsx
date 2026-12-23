import { useId, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Icon,
  InlineNote,
  RadioGroup,
  RadioGroupOption,
  SegmentedControl,
  Typography,
} from '@nevo/ui';
import type { SessionOptions, SessionReuseOption } from '@nevo/specflow-contracts/workflow';
import { AgentSession, SessionLink } from '../../features/sessions/start/choice/AgentSession';
import { startCatalogueFromProviders } from '../../features/sessions/start/catalogue/fromProviderDescriptors';
import { managedProviders } from '../../features/sessions/start/catalogue/providerDescriptors.stories-support';
import { providerLimitsScenario } from '../../features/sessions/limits/providerLimits.stories-support';
import { initialSelection } from '../../features/tasks/execution/agent/sessionChoice';
import { formatRelativeTime, useNow } from '../../shared/operations/panel/relativeTime';
import { productIcons } from '../../shared/product-icons';

/** Rows shown before "Show N more"; the selected one is always among them. */
const SHOWN = 5;

/**
 * PROTOTYPE ONLY: the start dialog of a step with the choice of every Session it may continue (ADR
 * 0030 decision 3), for the owner's acceptance. The frame, the commit note, the new Session's agent
 * and the texts are the product's; the list of Sessions is new.
 */
export function SessionChoiceMock({
  step,
  options,
}: {
  readonly step: string;
  readonly options: SessionOptions;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const labelId = useId();
  const pl = i18n.resolvedLanguage === 'pl';
  const [selection, setSelection] = useState(() => initialSelection(options));
  const [all, setAll] = useState(false);
  const [choice, setChoice] = useState<{ providerId: string; modelId: string; effort?: string }>({
    providerId: 'claude',
    modelId: 'opus',
    effort: 'high',
  });

  const available = options.reuse.filter((entry) => entry.available);
  const selected =
    selection.kind === 'reuse'
      ? options.reuse.find((entry) => entry.sessionId === selection.sessionId)
      : undefined;
  const titleOf = (entry: SessionReuseOption) =>
    t('workflowExecution.agent.session.originTitle', {
      step: entry.origin.stepTitle,
      attempt: entry.origin.attempt,
    });
  const agentOf = ({ launch, context }: SessionReuseOption) => {
    const provider = managedProviders.find((item) => item.providerId === launch.provider);
    const full = context && Math.round((context.occupiedTokens / context.capacityTokens) * 100);

    return [
      provider?.title,
      provider?.models.find((item) => item.modelId === launch.model)?.title,
      launch.effort,
      full === undefined
        ? undefined
        : pl
          ? `kontekst ${String(full)}%`
          : `context ${String(full)}%`,
    ]
      .filter(Boolean)
      .join(' · ');
  };

  const why = (entry: SessionReuseOption) =>
    entry.reason === 'session-busy'
      ? t('workflowExecution.agent.session.unavailable.sessionBusy')
      : entry.reason === 'session-archived'
        ? t('workflowExecution.agent.session.unavailable.sessionArchived')
        : t('workflowExecution.agent.session.unavailable.providerNotReady');

  const shown = all
    ? options.reuse
    : options.reuse.filter((entry, index) => index < SHOWN || entry === selected);
  const hidden = options.reuse.length - shown.length;
  const preferred = options.preferred;
  // The default cannot be continued now: a new Session is selected, and this says why.
  const blockedDefault =
    selection.kind === 'fresh' && preferred.kind === 'reuse'
      ? options.reuse.find((entry) => entry.sessionId === preferred.sessionId && !entry.available)
      : undefined;

  return (
    <Dialog open>
      <DialogContent
        closeLabel={t('common.close')}
        // No focus ring in the pictures; the product's dialog focuses Cancel.
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>
            {selected
              ? t('workflowExecution.agent.continueTitle', { step })
              : t('workflowExecution.agent.title', { step })}
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div className="grid content-start gap-6">
            <InlineNote tone="info" icon={productIcons.commit}>
              <Trans
                i18nKey="workflowExecution.agent.commit"
                values={{ branch: 'nevo-1/single-sign-on' }}
                components={{
                  code: <span className="font-mono whitespace-nowrap text-content-primary" />,
                }}
              />
            </InlineNote>
            {options.reuse.length > 0 ? (
              <div className="grid min-w-0 gap-2">
                <Typography as="p" variant="label-sm" id={labelId}>
                  {t('workflowExecution.agent.session.label')}
                </Typography>
                <SegmentedControl
                  className="w-full max-w-full"
                  aria-labelledby={labelId}
                  value={selection.kind === 'fresh' ? 'fresh' : 'existing'}
                  onValueChange={(value) => {
                    const next =
                      available.find(
                        (entry) =>
                          preferred.kind === 'reuse' && entry.sessionId === preferred.sessionId,
                      ) ?? available[0];
                    setSelection(
                      value === 'existing' && next
                        ? { kind: 'reuse', sessionId: next.sessionId }
                        : { kind: 'fresh' },
                    );
                  }}
                >
                  <SegmentedControl.Item value="fresh">
                    {t('workflowExecution.agent.session.option.fresh')}
                  </SegmentedControl.Item>
                  <SegmentedControl.Item value="existing" disabled={available.length === 0}>
                    {t('workflowExecution.agent.session.option.existing')}
                  </SegmentedControl.Item>
                </SegmentedControl>
                {blockedDefault ? (
                  <Typography as="p" variant="body-sm" className="text-content-secondary">
                    {t('workflowExecution.agent.session.unavailable.segment', {
                      session: titleOf(blockedDefault),
                      why: why(blockedDefault),
                    })}
                  </Typography>
                ) : null}
              </div>
            ) : null}
            {selected ? (
              <div className="grid min-w-0 gap-4">
                <RadioGroup
                  aria-label={t('workflowExecution.agent.session.option.existing')}
                  value={selected.sessionId}
                  onValueChange={(sessionId) => setSelection({ kind: 'reuse', sessionId })}
                >
                  {shown.map((entry) => (
                    <RadioGroupOption
                      key={entry.sessionId}
                      value={entry.sessionId}
                      disabled={!entry.available}
                      optionClassName="py-1"
                      label={
                        <>
                          {titleOf(entry)}
                          <span className="text-content-muted">
                            {` · ${formatRelativeTime(entry.origin.at, now, i18n.language) ?? ''}`}
                          </span>
                        </>
                      }
                      description={
                        <>
                          <span className="block">{agentOf(entry)}</span>
                          {entry.available ? null : (
                            <span className="block text-content-secondary">{why(entry)}</span>
                          )}
                        </>
                      }
                    />
                  ))}
                </RadioGroup>
                {hidden > 0 ? (
                  <div>
                    <Button size="sm" variant="secondary" onClick={() => setAll(true)}>
                      {t('workflowExecution.nowGrammar.showMore', { count: hidden })}
                    </Button>
                  </div>
                ) : options.omitted ? (
                  <Typography as="p" variant="body-sm" className="text-content-secondary">
                    {pl
                      ? `Starsze sesje, których tu nie ma: ${String(options.omitted)}.`
                      : `Older sessions not listed: ${String(options.omitted)}.`}
                  </Typography>
                ) : null}
                <p className="flex min-w-0 items-center gap-2 text-body-sm">
                  <Icon
                    name={productIcons.session.item}
                    size="sm"
                    className="shrink-0 text-content-secondary"
                  />
                  <SessionLink
                    sessionId={selected.sessionId}
                    title={pl ? 'Otwórz wybraną sesję' : 'Open the selected session'}
                  />
                </p>
              </div>
            ) : (
              <AgentSession
                mode="fresh"
                dense
                {...(options.reuse.length > 0
                  ? { heading: t('workflowExecution.agent.session.agent') }
                  : {})}
                role="Reviewer"
                launch={undefined}
                catalogue={{
                  status: 'ready',
                  catalogue: startCatalogueFromProviders(managedProviders),
                  providers: managedProviders,
                  limits: {
                    queryKey: ['mock-session-choice'],
                    read: () => Promise.resolve(providerLimitsScenario('typical')),
                  },
                }}
                choice={choice}
                onChoice={setChoice}
              />
            )}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary">{t('common.cancel')}</Button>
          <Button leadingIcon="circle-play">
            {selected
              ? t('workflowExecution.agent.submitContinue')
              : t('workflowExecution.agent.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
