import { useId, useMemo, type CSSProperties, type Ref, type ReactNode } from 'react';
import { Icon, cn } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { providerLimitState } from '@nevo/specflow-contracts/sessions';
import { useMessage } from '../../../../i18n/message';
import { ChoiceTile, ChoiceTileGroup } from '../../../../shared/controls/ChoiceTile';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { SessionProviderIcon } from '../../shared/SessionProviderIcon';
import { AgentTileLimits } from '../../limits/AgentTileLimits';
import {
  selectLimitWindows,
  type LimitsReading,
  type LimitWindowSelection,
} from '../../limits/limitWindows';
import type { StartCatalogue, StartProvider } from '../catalogue/startCatalogue';
import { useAgentPickerLayout, type AgentPickerLayout } from './useAgentPickerLayout';
import { AgentStatusGlyph, agentStatusText, type SpentLimit } from '../diagnostics/agentStatus';

/**
 * Which agent runs the new Session: a radio group of compact cards (`ChoiceTile` `compact`: the
 * 28 px logo, name and short status, without a trailing selection slot). The provider is fixed for the
 * life of a Session, so the Composer never offers this choice. Unavailable agents stay listed,
 * greyed out, but cannot be chosen; why, and how to fix it, is said once under the cards.
 *
 * The owning AgentConfiguration reads account limits; this pure picker matches its readings to
 * catalogue providers and presents each available agent's actual windows (AgentTileLimits).
 * A wide form (`sideBySide`) puts the cards in one row, at one height. Otherwise, down to a phone,
 * identity and quota facts share a compact row when their actual content fits. Narrow
 * hosts keep stacked cards; each card's quota group chooses one or two columns from its available measure.
 */
export function AgentPicker(
  picker: AgentTilesProps & {
    readings?: ReadonlyMap<string, LimitsReading>;
    limitsPending?: boolean;
  },
) {
  return <AgentTiles {...picker} />;
}

/** What is said at an agent: that it is the recommended one, and a short reason. */
export interface AgentMark {
  readonly recommended?: true;
  readonly text?: string;
}

interface AgentTilesProps {
  catalogue: StartCatalogue;
  providerId: string;
  /** The legend that names the group. */
  labelledBy: string;
  /** A wide form (Create): the cards may share one row. Absent: full-width rows, stacked cards. */
  sideBySide?: boolean | undefined;
  /** A dialog: the same cards and content with less space. */
  dense?: boolean | undefined;
  /** The line under the cards about the agents that cannot start. */
  describedBy?: string;
  onSelect: (providerId: string) => void;
  /** The group's element, where focus returns when what led away from it is gone. */
  groupRef?: Ref<HTMLDivElement>;
  /** By provider id. */
  marks?: ReadonlyMap<string, AgentMark> | undefined;
  /** The providers their own limit stops now, whatever their last reading says. */
  stopped?: readonly string[] | undefined;
  /** Controls shown only inside the selected card, as siblings of its radio label. */
  selectedConfiguration?: ReactNode;
}

function AgentTiles({
  catalogue,
  providerId,
  labelledBy,
  sideBySide = false,
  dense = false,
  describedBy,
  onSelect,
  groupRef,
  selectedConfiguration,
  marks,
  stopped,
  readings,
  limitsPending = false,
}: AgentTilesProps & {
  readings?: ReadonlyMap<string, LimitsReading> | undefined;
  /** The limits are still being read: their line stays free, so the settings do not move. */
  limitsPending?: boolean;
}) {
  const now = useNow();
  const { providers } = catalogue;
  const revision = useMemo(() => ({ providers, readings, now }), [providers, readings, now]);
  const { root, layout } = useAgentPickerLayout(revision, catalogue.demo, sideBySide, dense);
  const selections = providers.map((provider) => {
    const reading = readings?.get(provider.id);

    return provider.available && reading ? selectLimitWindows(reading, now) : undefined;
  });
  // No agent is listed: the availability note under the picker says why and offers a recheck.
  if (providers.length === 0) {
    return null;
  }

  return (
    <div ref={groupRef} className="contents">
      <div
        ref={root}
        className="@container relative min-w-0"
        data-agent-picker-layout={layout.beside ? 'beside' : layout.row ? 'rows' : 'cards'}
        style={{ '--agent-count': providers.length } as CSSProperties}
      >
        <span aria-hidden="true" inert className="pointer-events-none invisible absolute -z-10">
          <Icon name="circle-alert" size="sm" data-agent-status-glyph-measure="" />
        </span>
        <ChoiceTileGroup
          aria-labelledby={labelledBy}
          describedBy={describedBy}
          {...(dense ? { className: 'gap-2' } : {})}
          columns={
            layout.beside ? 'grid-cols-[repeat(var(--agent-count),minmax(0,1fr))]' : undefined
          }
        >
          {providers.map((provider, index) => (
            <AgentTile
              key={provider.id}
              provider={provider}
              demo={catalogue.demo}
              checked={providerId === provider.id}
              onSelect={() => onSelect(provider.id)}
              selection={selections[index]}
              spent={
                providerLimitState(readings?.get(provider.id), now).state === 'used-up'
                  ? 'used-up'
                  : stopped?.includes(provider.id)
                    ? 'stopped'
                    : undefined
              }
              mark={marks?.get(provider.id)}
              layout={layout}
              limitsPending={limitsPending}
              now={now}
              configuration={providerId === provider.id ? selectedConfiguration : undefined}
            />
          ))}
        </ChoiceTileGroup>
      </div>
    </div>
  );
}

function AgentTile({
  provider,
  demo,
  checked,
  onSelect,
  selection,
  spent,
  mark,
  layout,
  limitsPending,
  now,
  configuration,
}: {
  provider: StartProvider;
  demo: boolean;
  checked: boolean;
  onSelect: () => void;
  selection: LimitWindowSelection | undefined;
  spent: SpentLimit | undefined;
  mark: AgentMark | undefined;
  layout: AgentPickerLayout;
  limitsPending: boolean;
  now: number;
  configuration?: ReactNode;
}) {
  const text = useMessage();
  const { t } = useTranslation();
  const limitsId = useId();
  const markId = useId();
  // An unavailable agent shows no limits: its status and the note under the picker say enough.
  const facts = selection ? (
    <AgentTileLimits selection={selection} now={now} layout={layout} descriptionId={limitsId} />
  ) : !provider.available && provider.diagnosis?.detail ? (
    <span
      id={limitsId}
      className={cn(
        'min-w-0 text-body-sm text-content-secondary wrap-anywhere',
        // One line with the name and the status beside it.
        layout.row ? 'flex min-h-7 items-center' : 'block',
      )}
    >
      {provider.diagnosis.detail}
    </span>
  ) : undefined;

  return (
    <ChoiceTile
      size="compact"
      dense={layout.dense}
      name="provider"
      value={provider.id}
      checked={checked}
      disabled={!provider.available}
      onSelect={onSelect}
      icon={<SessionProviderIcon providerId={provider.icon} size="lg" />}
      title={provider.title}
      description={
        <>
          <AgentStatusGlyph provider={provider} demo={demo} spent={spent !== undefined} />
          {agentStatusText(provider, demo, text, spent)}
        </>
      }
      configuration={configuration}
      compactRow={
        layout.row
          ? {
              identityWidth: layout.identityWidth,
              statusWidth: layout.statusWidth,
              configurationBeside: !selection && !limitsPending && !mark,
            }
          : undefined
      }
      limits={
        mark || facts ? (
          <span className={cn('grid min-w-0', layout.dense ? 'gap-1.5' : 'gap-2')}>
            {mark ? (
              <span
                id={markId}
                className="min-w-0 text-body-sm text-content-secondary wrap-anywhere"
                data-agent-mark=""
              >
                {mark.recommended ? (
                  <span className="text-content-primary">
                    {t('workflowExecution.agent.recommendation.recommended')}
                  </span>
                ) : null}
                {mark.recommended && mark.text ? ' · ' : null}
                {mark.text}
              </span>
            ) : null}
            {facts}
          </span>
        ) : undefined
      }
      limitsDescriptionId={mark ? `${markId} ${limitsId}` : limitsId}
    />
  );
}
