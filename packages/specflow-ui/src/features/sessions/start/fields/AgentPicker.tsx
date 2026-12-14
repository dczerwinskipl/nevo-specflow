import { useId, useMemo, type Ref, type ReactNode } from 'react';
import { Icon } from '@nevo/ui';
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
import { useProviderLimitsState, type ProviderLimitsSource } from '../../limits/useProviderLimits';
import type { StartCatalogue, StartProvider } from '../catalogue/startCatalogue';
import { useAgentPickerLayout, type AgentPickerLayout } from './useAgentPickerLayout';
import { AgentStatusGlyph, agentStatusText } from '../diagnostics/agentStatus';
import { usePickerLayoutAnchor } from '../../limits/usePickerLayoutAnchor';
import { PickerLimitsFeedback } from '../../limits/PickerLimitsFeedback';

/**
 * Which agent runs the new Session: a radio group of compact cards (`ChoiceTile` `compact`: the
 * 28 px logo, name and short status, without a trailing selection slot). The provider is fixed for the
 * life of a Session, so the Composer never offers this choice. Unavailable agents stay listed,
 * greyed out, but cannot be chosen; why, and how to fix it, is said once under the cards.
 *
 * With `limits` each available agent's tile also shows its account's limits (`AgentTileLimits`),
 * read while the picker is shown (`useProviderLimits`) and matched to the catalogue by provider id.
 * Identity and quota facts share a compact row when their actual content fits the picker. Narrow
 * hosts keep cards; each card's quota group chooses one or two columns from its available measure.
 */
export function AgentPicker({
  limits,
  ...picker
}: AgentTilesProps & {
  /** Where the providers' account limits of this start are read; none shows no limits. */
  limits?: ProviderLimitsSource;
}) {
  return limits ? (
    <AgentPickerWithLimits {...picker} limits={limits} />
  ) : (
    <AgentTiles {...picker} />
  );
}

/** The picker reading its limits while it is mounted (a picker without a source reads nothing). */
function AgentPickerWithLimits({
  limits,
  ...picker
}: AgentTilesProps & { limits: ProviderLimitsSource }) {
  const root = usePickerLayoutAnchor(picker.providerId);
  const state = useProviderLimitsState(limits);

  return (
    <div ref={root} className="contents">
      <PickerLimitsFeedback state={state} />
      <AgentTiles {...picker} readings={state.readings} />
    </div>
  );
}

interface AgentTilesProps {
  catalogue: StartCatalogue;
  providerId: string;
  /** The legend that names the group. */
  labelledBy: string;
  /** The line under the cards about the agents that cannot start. */
  describedBy?: string;
  onSelect: (providerId: string) => void;
  /** The group's element, where focus returns when what led away from it is gone. */
  groupRef?: Ref<HTMLDivElement>;
  /** Controls shown only inside the selected card, as siblings of its radio label. */
  selectedConfiguration?: ReactNode;
}

function AgentTiles({
  catalogue,
  providerId,
  labelledBy,
  describedBy,
  onSelect,
  groupRef,
  selectedConfiguration,
  readings,
}: AgentTilesProps & { readings?: ReadonlyMap<string, LimitsReading> | undefined }) {
  const now = useNow();
  const { providers } = catalogue;
  const revision = useMemo(() => ({ providers, readings, now }), [providers, readings, now]);
  const { root, layout } = useAgentPickerLayout(revision, catalogue.demo);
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
        data-agent-picker-layout={layout.row ? 'rows' : 'cards'}
      >
        <span aria-hidden="true" inert className="pointer-events-none invisible absolute -z-10">
          <Icon name="circle-alert" size="sm" data-agent-status-glyph-measure="" />
        </span>
        <ChoiceTileGroup aria-labelledby={labelledBy} describedBy={describedBy}>
          {providers.map((provider, index) => (
            <AgentTile
              key={provider.id}
              provider={provider}
              demo={catalogue.demo}
              checked={providerId === provider.id}
              onSelect={() => onSelect(provider.id)}
              selection={selections[index]}
              layout={layout}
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
  layout,
  now,
  configuration,
}: {
  provider: StartProvider;
  demo: boolean;
  checked: boolean;
  onSelect: () => void;
  selection: LimitWindowSelection | undefined;
  layout: AgentPickerLayout;
  now: number;
  configuration?: ReactNode;
}) {
  const text = useMessage();
  const limitsId = useId();
  // An unavailable agent shows no limits: its status and the note under the picker say enough.

  return (
    <ChoiceTile
      size="compact"
      name="provider"
      value={provider.id}
      checked={checked}
      disabled={!provider.available}
      onSelect={onSelect}
      icon={<SessionProviderIcon providerId={provider.icon} size="lg" />}
      title={provider.title}
      description={
        <>
          <AgentStatusGlyph provider={provider} demo={demo} />
          {agentStatusText(provider, demo, text)}
        </>
      }
      configuration={configuration}
      compactIdentityWidth={layout.row ? layout.identityWidth : undefined}
      limits={
        selection ? (
          <AgentTileLimits
            selection={selection}
            now={now}
            layout={layout}
            descriptionId={limitsId}
          />
        ) : !provider.available && provider.diagnosis?.detail ? (
          <span
            id={limitsId}
            className="block min-w-0 text-body-sm text-content-secondary wrap-anywhere"
          >
            {provider.diagnosis.detail}
          </span>
        ) : undefined
      }
      limitsDescriptionId={limitsId}
    />
  );
}
