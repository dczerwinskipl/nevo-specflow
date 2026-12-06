import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import {
  Button,
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
  Progress,
  Typography,
  cn,
} from '@nevo/ui';
import { workModeFor } from '@nevo/specflow-contracts/sessions';
import { ChoiceTile, ChoiceTileGroup } from '../../../shared/controls/ChoiceTile';
import { useMessage } from '../../../i18n/message';
import { SessionProviderIcon } from '../shared/SessionProviderIcon';
import { AgentStatusGlyph, agentStatusText } from './diagnostics/agentStatus';
import { AgentAvailabilityNote } from './diagnostics/AgentAvailabilityNote';
import { startCatalogueFromProviders } from './catalogue/fromProviderDescriptors';
import {
  managedProviders,
  antigravityTurnedOff,
} from './catalogue/providerDescriptors.stories-support';
import { providerLimitsScenario } from '../limits/providerLimits.stories-support';
import { selectLimitWindows, type LimitWindowSelection } from '../limits/limitWindows';
import {
  formatResetTime,
  LimitResetTime,
  limitFillStyle,
  limitWindowName,
  formatShortWindowLabel,
} from '../limits/limitPresentation';
import { StaleMark } from '../shared/StaleMark';
import { listedModes } from './choice/agentChoice';
import { WorkModeField } from './fields/WorkModeField';
import type { StartProvider } from './catalogue/startCatalogue';

export type ConfigurationVariant = 'paired' | 'combined';
export type ConfigurationHost = 'create' | 'session' | 'run';
interface Value {
  providerId: string;
  modelId: string;
  effort?: string;
}

/** UNACCEPTED shared composition. Existing cards/logos/status/material recipes are reused. */
function AlignedLimits({
  selection,
  now,
  id,
  windows,
  metadataBelow,
  captionHeights,
}: {
  selection: LimitWindowSelection;
  now: number;
  id: string;
  windows: readonly number[];
  metadataBelow: boolean;
  captionHeights: Readonly<Record<number, number>>;
}) {
  const { t, i18n } = useTranslation();
  const allStale = selection.shown.length > 0 && selection.shown.every((entry) => entry.stale);

  return (
    <span className="grid gap-3" data-review-limits="">
      {windows.map((seconds) => {
        const entry = selection.shown.find((item) => item.window.windowSeconds === seconds);
        const reset =
          entry?.nearLimit && entry.resetsAt
            ? formatResetTime(entry.resetsAt, i18n.language, now)
            : undefined;
        const name = entry
          ? limitWindowName(entry.window, 'short', t)
          : formatShortWindowLabel(seconds, t);

        return (
          <span
            key={seconds}
            className="grid min-w-0 content-start gap-1"
            data-review-window={seconds}
          >
            <span
              className={cn(
                'grid min-w-0 gap-x-3 text-body-sm',
                metadataBelow ? 'gap-y-0.5' : 'grid-cols-[minmax(0,1fr)_auto] items-end',
              )}
            >
              <span
                className="flex min-w-0 items-end text-content-secondary"
                style={{ minHeight: captionHeights[seconds] ?? 20 }}
              >
                <span data-review-caption={seconds} data-review-caption-name={name}>
                  {name}
                  {entry?.stale &&
                    (!allStale ||
                      entry.window.windowSeconds === selection.shown[0]?.window.windowSeconds) && (
                      <StaleMark plain />
                    )}
                </span>
              </span>
              <span className="flex min-h-5 items-center justify-end gap-2 whitespace-nowrap tabular-nums text-content-primary">
                <span
                  data-review-metadata=""
                  className="inline-flex items-center gap-2 whitespace-nowrap"
                >
                  {reset && <LimitResetTime time={reset} />}
                  <span>{entry ? `${entry.percentage}%` : 'Brak odczytu'}</span>
                </span>
              </span>
            </span>
            {entry ? (
              <Progress
                aria-label={name}
                size="compact"
                value={entry.percentage}
                max={100}
                style={
                  entry.tone === 'default'
                    ? ({
                        '--color-progress-fill': 'var(--color-content-muted)',
                      } as React.CSSProperties)
                    : limitFillStyle(entry.tone)
                }
              />
            ) : (
              <span aria-hidden="true" className="invisible">
                <Progress aria-label={name} size="compact" value={0} />
              </span>
            )}
          </span>
        );
      })}
      <span id={id} className="sr-only">
        {selection.shown
          .map(
            (entry) =>
              `${limitWindowName(entry.window, 'full', t)}: ${entry.percentage}% użyto. ${entry.stale ? 'Odczyt może być nieaktualny. ' : ''}${entry.nearLimit && entry.resetsAt ? `Odnowienie ${formatResetTime(entry.resetsAt, i18n.language, now)}.` : ''}`,
          )
          .join(' ')}
      </span>
    </span>
  );
}

/** Same ghost Button and menu radio recipe as the current compact composer selector. */
function ConfigurationModelEffort({
  variant,
  provider,
  value,
  onChange,
}: {
  variant: ConfigurationVariant;
  provider: StartProvider;
  value: Value;
  onChange: (modelId: string, effort?: string) => void;
}) {
  const model = provider.models.find((item) => item.id === value.modelId);
  const efforts = model?.efforts ?? [];
  const modelLabel = model?.title ?? 'Wybierz model';
  const effortLabel = value.effort ?? 'Domyślny';
  const modelItems = (
    <MenuRadioGroup value={value.modelId}>
      {provider.models.map((item) => (
        <MenuRadioItem
          key={item.id}
          value={item.id}
          textValue={`${item.title} ${item.id}`}
          className="pointer-coarse:min-h-11"
          description={
            provider.models.filter((other) => other.title === item.title).length > 1
              ? item.id
              : undefined
          }
          onSelect={(event) => {
            const kept =
              value.effort && item.efforts.includes(value.effort) ? value.effort : undefined;
            onChange(item.id, kept);
            if (variant === 'combined') {
              event.preventDefault();
            }
          }}
        >
          {item.title}
        </MenuRadioItem>
      ))}
    </MenuRadioGroup>
  );
  const effortItems = (
    <MenuRadioGroup value={value.effort ?? 'provider-default'}>
      <MenuRadioItem
        className="pointer-coarse:min-h-11"
        value="provider-default"
        aria-label="Domyślny dostawcy"
        onSelect={() => onChange(value.modelId, undefined)}
      >
        Domyślny
      </MenuRadioItem>
      {efforts.map((effort) => (
        <MenuRadioItem
          className="pointer-coarse:min-h-11"
          key={effort}
          value={effort}
          onSelect={() => onChange(value.modelId, effort)}
        >
          {effort}
        </MenuRadioItem>
      ))}
    </MenuRadioGroup>
  );
  if (!provider.models.length) {
    return (
      <p className="text-body-sm text-content-secondary">Model i effort: domyślne dostawcy.</p>
    );
  }

  if (variant === 'combined') {
    return (
      <div role="group" aria-label="Model i effort" className="min-w-0">
        <Menu>
          <MenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              trailingIcon={ChevronDown}
              labelOverflow="wrap"
              className="max-w-full pointer-coarse:min-h-11"
              aria-label={`Model i effort: ${modelLabel}, ${effortLabel}`}
            >
              <span className="font-normal">Model:</span> {modelLabel}
              <span className="font-normal"> · Effort: {effortLabel}</span>
            </Button>
          </MenuTrigger>
          <MenuContent aria-label="Model i effort" className="w-104 p-2">
            <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] items-start gap-3">
              <div className="min-w-0">
                <MenuLabel>Model</MenuLabel>
                <div className="max-h-[min(12rem,35dvh)] overflow-y-auto overscroll-contain">
                  {modelItems}
                </div>
              </div>
              <div className="min-w-0">
                <MenuLabel>Effort</MenuLabel>
                {model && efforts.length ? (
                  effortItems
                ) : (
                  <p className="p-2 text-body-sm text-content-muted">
                    {model
                      ? 'Domyślny dostawcy. Ten model nie oferuje wyboru effort.'
                      : 'Najpierw wybierz model.'}
                  </p>
                )}
              </div>
            </div>
          </MenuContent>
        </Menu>
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label="Model i effort"
      className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1"
    >
      <Menu>
        <MenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            trailingIcon={ChevronDown}
            labelOverflow="wrap"
            className="max-w-64 pointer-coarse:min-h-11"
            aria-label={`Model: ${modelLabel}`}
          >
            <span className="font-normal">Model:</span> {modelLabel}
          </Button>
        </MenuTrigger>
        <MenuContent aria-label="Model" className="w-64 p-2">
          <MenuLabel>Model</MenuLabel>
          <div className="max-h-[min(12rem,35dvh)] overflow-y-auto overscroll-contain">
            {modelItems}
          </div>
        </MenuContent>
      </Menu>
      <Menu>
        <MenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            trailingIcon={ChevronDown}
            className="pointer-coarse:min-h-11"
            disabled={!model || !efforts.length}
            aria-label={`Effort: ${effortLabel}`}
          >
            <span className="font-normal">Effort:</span> {effortLabel}
          </Button>
        </MenuTrigger>
        <MenuContent aria-label="Effort" className="w-48">
          <MenuLabel>Effort</MenuLabel>
          {effortItems}
        </MenuContent>
      </Menu>
    </div>
  );
}

/** One shared story-only configuration used verbatim in all three hosts. */
export function SharedAgentConfiguration({
  variant,
  host = 'create',
  unavailable = false,
  initialProvider = 'claude',
  telemetry = 'typical',
  onModelChange,
}: {
  variant: ConfigurationVariant;
  host?: ConfigurationHost;
  unavailable?: boolean;
  initialProvider?: string;
  telemetry?: 'typical' | 'uneven';
  onModelChange?: (modelId: string) => void;
}) {
  const id = useId();
  const text = useMessage();
  const picker = useRef<HTMLDivElement>(null);
  const providers = useMemo(
    () =>
      managedProviders.map((provider) =>
        unavailable && provider.providerId === 'antigravity' ? antigravityTurnedOff : provider,
      ),
    [unavailable],
  );
  const catalogue = useMemo(() => startCatalogueFromProviders(providers), [providers]);
  const limits = useMemo(() => {
    const fixture = providerLimitsScenario('nearAndAtLimit');
    if (telemetry !== 'uneven') {
      return fixture;
    }

    return {
      ...fixture,
      items: fixture.items.map((item) => {
        if (item.limits.status !== 'available') {
          return item;
        }

        const windows = item.limits.value.windows
          .filter((window) => item.providerId !== 'claude' || window.windowSeconds === 604800)
          .map((window) => {
            if (item.providerId === 'claude') {
              return { ...window, resetsAt: undefined };
            }

            if (item.providerId !== 'antigravity') {
              return window;
            }

            return {
              ...window,
              modelGroup: 'Gemini Models — Extended context and reasoning',
              resetsAt: new Date(Date.now() + 8 * 86400000).toISOString(),
            };
          });

        return { ...item, limits: { ...item.limits, value: { ...item.limits.value, windows } } };
      }),
    };
  }, [telemetry]);
  const [now] = useState(Date.now);
  const [choice, setChoice] = useState<Value>({
    providerId: initialProvider,
    modelId:
      host === 'session'
        ? ''
        : initialProvider === 'claude'
          ? 'claude-sonnet'
          : initialProvider === 'antigravity'
            ? 'agy-1'
            : '',
    ...(host === 'run' ? { effort: 'high' } : {}),
  });
  const provider = catalogue.providers.find((item) => item.id === choice.providerId)!;
  const [mode, setMode] = useState(provider.defaultModeId ?? '');

  const root = useRef<HTMLDivElement>(null);
  const [fitsInline, setFitsInline] = useState(false);
  const [captionHeights, setCaptionHeights] = useState<Record<number, number>>({});
  const selections = catalogue.providers.map((item) => {
    const reading = limits.items.find((value) => value.providerId === item.id)?.limits;

    return item.available && reading ? selectLimitWindows(reading, now) : undefined;
  });
  const windows = [
    ...new Set(
      selections.flatMap(
        (selection) => selection?.shown.map((entry) => entry.window.windowSeconds) ?? [],
      ),
    ),
  ].sort((a, b) => a - b);
  // One layout decision for the entire set, never random wrapping of an individual reset value.
  const metadataBelow = !fitsInline;
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) {
      return;
    }

    const measure = () => {
      const context = document.createElement('canvas').getContext('2d');
      let allFit = true;
      const heights: Record<number, number> = {};
      element.querySelectorAll<HTMLElement>('[data-review-caption]').forEach((caption) => {
        const row = caption.parentElement?.parentElement;
        const metadata = row?.querySelector<HTMLElement>('[data-review-metadata]');
        if (context && row && metadata) {
          const font = getComputedStyle(caption);
          context.font = `${font.fontWeight} ${font.fontSize} ${font.fontFamily}`;
          const nameWidth = context.measureText(caption.dataset.reviewCaptionName ?? '').width;
          const staleWidth = caption.querySelector('svg')?.getBoundingClientRect().width ?? 0;
          if (
            nameWidth + staleWidth + metadata.getBoundingClientRect().width + 12 >
            row.getBoundingClientRect().width
          ) {
            allFit = false;
          }
        }

        const seconds = Number(caption.dataset.reviewCaption);
        heights[seconds] = Math.max(heights[seconds] ?? 20, caption.getBoundingClientRect().height);
      });
      setFitsInline(allFit);
      setCaptionHeights((previous) =>
        JSON.stringify(previous) === JSON.stringify(heights) ? previous : heights,
      );
    };

    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element
      .querySelectorAll('[data-review-caption]')
      .forEach((caption) => observer.observe(caption));
    void document.fonts.ready.then(measure);
    measure();

    return () => observer.disconnect();
  }, [unavailable, telemetry, metadataBelow]);

  return (
    <div ref={root} className="@container grid min-w-0 gap-3" data-review-configuration={variant}>
      <Typography as="h3" id={id} variant="label-md">
        Agent
      </Typography>
      <div ref={picker}>
        <ChoiceTileGroup aria-labelledby={id} columns="@2xl:grid-cols-3">
          {catalogue.providers.map((item) => {
            const reading = limits.items.find((value) => value.providerId === item.id)?.limits;
            const selection =
              reading && item.available ? selectLimitWindows(reading, now) : undefined;

            return (
              <ChoiceTile
                key={item.id}
                name={`provider-${id}`}
                value={item.id}
                checked={choice.providerId === item.id}
                disabled={!item.available}
                onSelect={() => {
                  onModelChange?.(host === 'session' ? '' : (item.models[0]?.id ?? ''));
                  setChoice({
                    providerId: item.id,
                    modelId: host === 'session' ? '' : (item.models[0]?.id ?? ''),
                  });
                  setMode(item.defaultModeId ?? '');
                }}
                size="compact"
                stackAt="2xl"
                title={
                  <span className="flex min-h-11 flex-col items-start justify-center gap-1 @min-[20rem]:min-h-7 @min-[20rem]:flex-row @min-[20rem]:items-center @min-[20rem]:justify-between @2xl:min-h-11 @2xl:flex-col @2xl:items-start @2xl:justify-center @min-[52rem]:min-h-7 @min-[52rem]:flex-row @min-[52rem]:items-center @min-[52rem]:justify-between">
                    <span>{item.title}</span>
                    <span className="flex items-center gap-1.5 whitespace-nowrap text-body-sm font-normal text-content-secondary">
                      <AgentStatusGlyph provider={item} />
                      {agentStatusText(item, false, text)}
                    </span>
                  </span>
                }
                icon={<SessionProviderIcon providerId={item.icon} size="lg" />}
                limits={
                  selection ? (
                    <AlignedLimits
                      selection={selection}
                      now={now}
                      id={`${id}-${item.id}`}
                      windows={windows}
                      metadataBelow={metadataBelow}
                      captionHeights={captionHeights}
                    />
                  ) : (
                    <span
                      id={`${id}-${item.id}`}
                      className="grid min-h-16 content-start text-body-sm text-content-secondary"
                    >
                      {item.available
                        ? 'Limity niedostępne.'
                        : item.reason
                          ? text(item.reason)
                          : 'Wyłączony w konfiguracji stacji. Szczegóły w „Jak naprawić” poniżej.'}
                    </span>
                  )
                }
                limitsDescriptionId={`${id}-${item.id}`}
              />
            );
          })}
        </ChoiceTileGroup>
      </div>
      <ConfigurationModelEffort
        variant={variant}
        provider={provider}
        value={choice}
        onChange={(modelId, effort) => {
          onModelChange?.(modelId);
          setChoice((previous) => ({
            ...previous,
            modelId,
            ...(host === 'session'
              ? { effort: modelId === previous.modelId ? effort : undefined }
              : { effort }),
          }));
        }}
      />
      {host === 'session' ? (
        <div className="w-fit min-w-40">
          <WorkModeField
            modes={listedModes(
              provider,
              provider.models.find((item) => item.id === choice.modelId),
            )}
            value={mode}
            disabled={Boolean(provider.models.length && !choice.modelId)}
            onChange={setMode}
          />
        </div>
      ) : (
        <p className="text-body-sm text-content-secondary">
          Agent pracuje w trybie „
          {workModeFor(
            providers.find((item) => item.providerId === choice.providerId),
            choice.modelId,
          )?.title ?? 'Domyślny dostawcy'}
          ”.
        </p>
      )}
      <div className="min-w-0">
        <AgentAvailabilityNote
          id={`${id}-availability`}
          catalogue={catalogue}
          refreshing={false}
          focusFallback={() => picker.current}
        />
      </div>
    </div>
  );
}
