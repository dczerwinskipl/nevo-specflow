import { useId, type Ref } from 'react';
import { cn } from '@nevo/ui';
import { useMessage } from '../../../../i18n/message';
import { ChoiceTile, ChoiceTileGroup } from '../../../../shared/controls/ChoiceTile';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { SessionProviderIcon } from '../../shared/SessionProviderIcon';
import { AgentTileLimits, type AgentTileStackAt } from '../../limits/AgentTileLimits';
import { selectLimitWindows, type LimitsReading } from '../../limits/limitWindows';
import { useProviderLimits, type ProviderLimitsSource } from '../../limits/useProviderLimits';
import type { StartCatalogue, StartProvider } from '../catalogue/startCatalogue';
import { AgentStatusGlyph, agentStatusText } from '../diagnostics/agentStatus';

/**
 * Which agent runs the new Session: a radio group of compact cards (`ChoiceTile` `compact`: the
 * 28 px logo, the name over the short status, a fixed check slot). The provider is fixed for the
 * life of a Session, so the Composer never offers this choice. Unavailable agents stay listed,
 * greyed out, but cannot be chosen; why, and how to fix it, is said once under the cards.
 *
 * With `limits` each available agent's tile also shows its account's limits (`AgentTileLimits`),
 * read while the picker is shown (`useProviderLimits`) and matched to the catalogue by provider id.
 * From the group's multi-column breakpoint a tile is a column (header, status, then the limits
 * stacked); below it (one tile per row, every phone) a row with the bars side by side.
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
  return <AgentTiles {...picker} readings={useProviderLimits(limits)} />;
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
}

function AgentTiles({
  catalogue,
  providerId,
  labelledBy,
  describedBy,
  onSelect,
  groupRef,
  readings,
}: AgentTilesProps & { readings?: ReadonlyMap<string, LimitsReading> | undefined }) {
  const now = useNow();
  const { providers } = catalogue;
  // No agent is listed: the availability note under the picker says why and offers a recheck.
  if (providers.length === 0) {
    return null;
  }

  const columns = cn(
    providers.length === 3 ? '@2xl:grid-cols-3' : providers.length > 1 && '@lg:grid-cols-2',
    providers.length >= 5 && '@2xl:grid-cols-3',
  );
  // The breakpoint from which the group has more than one column (see `columns`).
  const stackAt: AgentTileStackAt | undefined =
    providers.length === 3 ? '2xl' : providers.length > 1 ? 'lg' : undefined;

  return (
    <div ref={groupRef} className="contents">
      <ChoiceTileGroup aria-labelledby={labelledBy} columns={columns} describedBy={describedBy}>
        {providers.map((provider) => (
          <AgentTile
            key={provider.id}
            provider={provider}
            demo={catalogue.demo}
            checked={providerId === provider.id}
            onSelect={() => onSelect(provider.id)}
            reading={readings?.get(provider.id)}
            now={now}
            stackAt={stackAt}
          />
        ))}
      </ChoiceTileGroup>
    </div>
  );
}

function AgentTile({
  provider,
  demo,
  checked,
  onSelect,
  reading,
  now,
  stackAt,
}: {
  provider: StartProvider;
  demo: boolean;
  checked: boolean;
  onSelect: () => void;
  reading: LimitsReading | undefined;
  now: number;
  stackAt: AgentTileStackAt | undefined;
}) {
  const text = useMessage();
  const limitsId = useId();
  // An unavailable agent shows no limits: its status and the note under the picker say enough.
  const selection = provider.available && reading ? selectLimitWindows(reading, now) : undefined;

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
      stackAt={stackAt}
      limits={
        selection ? (
          <AgentTileLimits
            selection={selection}
            now={now}
            stackAt={stackAt}
            descriptionId={limitsId}
          />
        ) : undefined
      }
      limitsDescriptionId={limitsId}
    />
  );
}
