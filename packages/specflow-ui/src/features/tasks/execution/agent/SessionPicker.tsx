import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Icon, Typography, cn } from '@nevo/ui';
import type { SessionReuseOption } from '@nevo/specflow-contracts/workflow';
import { agentDisplayName } from '../../../../shared/agents/agentDisplayName';
import { ChoiceTile, ChoiceTileGroup } from '../../../../shared/controls/ChoiceTile';
import { formatRelativeTime, useNow } from '../../../../shared/operations/panel/relativeTime';
import { productIcons } from '../../../../shared/product-icons';
import { SessionLink, SessionProviderIcon, type AgentCatalogue } from '../../../sessions';
import { reuseSessionDisplayTitle } from './executionTarget';
import { choosable, providerHeld } from './sessionChoice';

/** Sessions listed before "Show N more"; the selected one is always among the listed. */
const SHOWN = 3;

/**
 * The Sessions a new attempt may continue (ADR 0030), newest first, on the agent picker's card: the
 * provider's mark, the last work in the Session and the facts to choose it by. One that cannot be
 * continued only for now can be selected and says why; one that never can is not a choice.
 */
export function SessionPicker({
  sessions,
  selectedId,
  omitted,
  catalogue,
  unavailableWhy,
  recommendedId,
  limitUsedUp,
  onSelect,
}: {
  readonly sessions: readonly SessionReuseOption[];
  readonly selectedId: string;
  /** How many older Sessions of the run the Runtime left out of the list. */
  readonly omitted: number | undefined;
  readonly catalogue: AgentCatalogue;
  /**
   * Why the Session cannot be continued; the selected one also says what to do. `undefined` when
   * the dialog says it (the Session's agent holds the checkout).
   */
  readonly unavailableWhy: (entry: SessionReuseOption, selected: boolean) => string | undefined;
  /** The Session the Runtime recommends. */
  readonly recommendedId?: string | undefined;
  /** Whether the provider's limit reading is at 100 %; its Sessions can still be continued. */
  readonly limitUsedUp: (provider: string) => boolean;
  readonly onSelect: (sessionId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const name = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  const shown = all
    ? sessions
    : sessions.filter((entry, index) => index < SHOWN || entry.sessionId === selectedId);
  const hidden = sessions.length - shown.length;
  const selected = sessions.find((entry) => entry.sessionId === selectedId);

  // "Show N more" goes away with its click: focus goes on to the first Session it revealed that is a
  // choice, else back to the selected one.
  useEffect(() => {
    if (all) {
      const radios = [...(listRef.current?.querySelectorAll<HTMLInputElement>('input') ?? [])];
      const enabled = radios.filter((radio) => !radio.disabled);
      (
        enabled.find((radio) => !radio.checked && radios.indexOf(radio) >= SHOWN) ??
        enabled.find((radio) => radio.checked) ??
        enabled[0]
      )?.focus();
    }
  }, [all]);

  const providerOf = ({ launch }: SessionReuseOption) =>
    catalogue.status === 'ready'
      ? catalogue.providers.find((provider) => provider.providerId === launch.provider)
      : undefined;
  const factsOf = (entry: SessionReuseOption) => {
    const { launch, context, origin } = entry;
    const percent = context
      ? Math.min(100, Math.round((context.occupiedTokens / context.capacityTokens) * 100))
      : 0;

    return [
      providerOf(entry)?.models.find((model) => model.modelId === launch.model)?.title ??
        launch.model,
      launch.effort,
      formatRelativeTime(origin.at, now, i18n.language),
      percent > 0 ? t('workflowExecution.agent.session.context', { percent }) : undefined,
    ].filter((fact): fact is string => Boolean(fact));
  };

  return (
    <div className="grid min-w-0 gap-4">
      <div ref={listRef}>
        <ChoiceTileGroup
          aria-label={t('workflowExecution.agent.session.option.existing')}
          className="gap-2"
        >
          {shown.map((entry) => {
            const isSelected = entry.sessionId === selectedId;
            const why = entry.available ? undefined : unavailableWhy(entry, isSelected);

            return (
              <ChoiceTile
                key={entry.sessionId}
                size="row"
                name={name}
                value={entry.sessionId}
                checked={isSelected}
                disabled={!choosable(entry)}
                onSelect={() => onSelect(entry.sessionId)}
                icon={<SessionProviderIcon providerId={entry.launch.provider} size="md" />}
                title={reuseSessionDisplayTitle(t, entry)}
                description={
                  <>
                    {/* The mark says it to the eye. */}
                    <span className="sr-only">
                      {`${providerOf(entry)?.title ?? agentDisplayName({ provider: entry.launch.provider })} · `}
                    </span>
                    {factsOf(entry).map((fact, index) => (
                      <Fragment key={fact}>
                        {index > 0 ? ' · ' : null}
                        <span className="whitespace-nowrap">{fact}</span>
                      </Fragment>
                    ))}
                    {providerHeld(entry) || limitUsedUp(entry.launch.provider) ? (
                      <>
                        {' · '}
                        <span
                          className={cn(
                            'whitespace-nowrap',
                            !providerHeld(entry) && 'text-status-attention',
                          )}
                        >
                          {t(
                            entry.cause === 'provider-limit'
                              ? 'create.provider.limitReached'
                              : providerHeld(entry)
                                ? 'create.provider.unavailableNow'
                                : 'create.provider.limitUsedUp',
                          )}
                        </span>
                      </>
                    ) : null}
                    {entry.sessionId === recommendedId ? (
                      <span className="mt-0.5 block text-content-primary">
                        {t('workflowExecution.agent.recommendation.recommended')}
                      </span>
                    ) : null}
                    {why ? <span className="mt-0.5 block">{why}</span> : null}
                  </>
                }
              />
            );
          })}
        </ChoiceTileGroup>
      </div>
      {hidden > 0 ? (
        <div>
          <Button size="sm" variant="secondary" onClick={() => setAll(true)}>
            {t('workflowExecution.nowGrammar.showMore', { count: hidden })}
          </Button>
        </div>
      ) : omitted ? (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {t('workflowExecution.agent.session.omitted', { number: omitted })}
        </Typography>
      ) : null}
      {selected && selected.reason !== 'session-missing' ? (
        <p className="flex min-w-0 items-center gap-2 text-body-sm">
          <Icon
            name={productIcons.session.item}
            size="sm"
            className="shrink-0 text-content-secondary"
          />
          <SessionLink
            sessionId={selected.sessionId}
            title={t('workflowExecution.agent.session.openSelected')}
          />
        </p>
      ) : null}
    </div>
  );
}
