import { Fragment, useId, useState } from 'react';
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
  SegmentedControl,
  Typography,
  choiceSurfaceClassName,
  cn,
} from '@nevo/ui';
import type { SessionOptions, SessionReuseOption } from '@nevo/specflow-contracts/workflow';
import { AgentSession, SessionLink } from '../../features/sessions/start/choice/AgentSession';
import { startCatalogueFromProviders } from '../../features/sessions/start/catalogue/fromProviderDescriptors';
import { managedProviders } from '../../features/sessions/start/catalogue/providerDescriptors.stories-support';
import { providerLimitsScenario } from '../../features/sessions/limits/providerLimits.stories-support';
import { initialSelection } from '../../features/tasks/execution/agent/sessionChoice';
import { formatRelativeTime, useNow } from '../../shared/operations/panel/relativeTime';
import { ChoiceTileGroup } from '../../shared/controls/ChoiceTile';
import { SessionProviderIcon } from '../../features/sessions/shared/SessionProviderIcon';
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
  const providerOf = ({ launch }: SessionReuseOption) =>
    managedProviders.find((item) => item.providerId === launch.provider);
  const factsOf = (entry: SessionReuseOption) => {
    const { launch, context, origin } = entry;
    const full = context && Math.round((context.occupiedTokens / context.capacityTokens) * 100);

    return [
      providerOf(entry)?.models.find((item) => item.modelId === launch.model)?.title,
      launch.effort,
      formatRelativeTime(origin.at, now, i18n.language),
      full === undefined ? undefined : `${pl ? 'kontekst' : 'context'} ${String(full)}%`,
    ].filter((fact): fact is string => Boolean(fact));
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
                <ChoiceTileGroup
                  aria-label={t('workflowExecution.agent.session.option.existing')}
                  className="gap-2"
                >
                  {shown.map((entry) => (
                    <SessionTile
                      key={entry.sessionId}
                      value={entry.sessionId}
                      checked={entry === selected}
                      disabled={!entry.available}
                      onSelect={() => setSelection({ kind: 'reuse', sessionId: entry.sessionId })}
                      providerId={entry.launch.provider}
                      providerTitle={providerOf(entry)?.title}
                      title={titleOf(entry)}
                      facts={factsOf(entry)}
                      reason={entry.available ? undefined : why(entry)}
                    />
                  ))}
                </ChoiceTileGroup>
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

/** One Session, on the agent picker's card: its provider's mark, the last work and the facts. */
function SessionTile({
  value,
  checked,
  disabled,
  onSelect,
  providerId,
  providerTitle,
  title,
  facts,
  reason,
}: {
  readonly value: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onSelect: () => void;
  readonly providerId: string;
  readonly providerTitle: string | undefined;
  readonly title: string;
  readonly facts: readonly string[];
  readonly reason: string | undefined;
}) {
  const id = useId();

  return (
    <label
      className={cn(
        choiceSurfaceClassName,
        'grid grid-cols-[1.5rem_minmax(0,1fr)] items-center gap-x-3 px-3.5 py-2.5',
      )}
    >
      <input
        className="sr-only"
        type="radio"
        name="session"
        value={value}
        checked={checked}
        disabled={disabled}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-facts`}
        onChange={onSelect}
      />
      <span className={cn('flex', disabled && 'text-content-muted opacity-60 grayscale')}>
        <SessionProviderIcon providerId={providerId} size="md" />
      </span>
      <span className="min-w-0 wrap-anywhere">
        <span
          id={`${id}-title`}
          className={cn(
            'block text-title-sm',
            disabled ? 'text-content-secondary' : 'text-content-primary',
          )}
        >
          {title}
        </span>
        <span id={`${id}-facts`} className="mt-0.5 block text-body-sm text-content-secondary">
          {/* The mark says it to the eye. */}
          <span className="sr-only">{`${providerTitle ?? ''} · `}</span>
          {facts.map((fact, index) => (
            <Fragment key={fact}>
              {index > 0 ? ' · ' : null}
              <span className="whitespace-nowrap">{fact}</span>
            </Fragment>
          ))}
          {reason ? <span className="mt-0.5 block">{reason}</span> : null}
        </span>
      </span>
    </label>
  );
}
