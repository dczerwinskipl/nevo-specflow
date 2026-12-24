import { Icon, StatusIndicator } from '@nevo/ui';
import { message, type Message } from '../../../../i18n/message';
import type { StartProvider } from '../catalogue/startCatalogue';
import { providerStatus } from '../fields/providerStatus';
import { providerAvailabilityStatuses } from '../catalogue/providerDiagnosis';

/**
 * An available agent whose limit is spent: `used-up` by its reading, or `stopped`: the provider
 * stopped on it, whatever the last reading says. It can still be chosen.
 */
export type SpentLimit = 'used-up' | 'stopped';

/** Stable horizontal budget for every known availability state in this catalogue's context. */
export function agentStatusLabels(
  demo: boolean,
  text: (value: Message | string) => string,
): readonly string[] {
  return [
    message(demo ? 'create.provider.availableDemo' : 'create.provider.available'),
    message('create.provider.limitUsedUp'),
    message('create.provider.limitReached'),
    ...(demo
      ? [message('create.provider.unavailable')]
      : Object.values(providerAvailabilityStatuses)),
  ].map(text);
}

/**
 * The agent's short status: the catalogue's own vocabulary, else (a catalogue without reason codes,
 * the demo) its availability label.
 */
export function agentStatusText(
  provider: StartProvider,
  demo: boolean,
  text: (value: Message | string) => string,
  limit?: SpentLimit,
): string {
  if (provider.available && limit) {
    return text(
      limit === 'used-up'
        ? message('create.provider.limitUsedUp')
        : message('create.provider.limitReached'),
    );
  }

  return text(provider.status ?? providerStatus(provider, { demo }).availability);
}

/**
 * The glyph before the status: the availability dot, the alert of a confirmed unavailability, or
 * a neutral clock for a check that gave no result (pending, not an error).
 */
export function AgentStatusGlyph({
  provider,
  demo = false,
  spent = false,
}: {
  provider: StartProvider;
  demo?: boolean;
  /** Its limit is spent (`SpentLimit`). */
  spent?: boolean;
}) {
  if (provider.available) {
    // The box of the icons below, so every status text starts at one edge.
    return (
      <span className="flex size-icon-sm shrink-0 items-center justify-center">
        <StatusIndicator tone={spent ? 'attention' : demo ? 'info' : 'success'} />
      </span>
    );
  }

  return (
    <Icon
      name={provider.undetermined ? 'clock' : 'circle-alert'}
      size="sm"
      aria-hidden="true"
      className="text-content-muted"
    />
  );
}
