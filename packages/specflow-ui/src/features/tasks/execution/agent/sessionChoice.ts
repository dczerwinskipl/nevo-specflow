import type {
  SessionOptions,
  SessionReuseOption,
  SessionSelection,
} from '@nevo/specflow-contracts/workflow';

/**
 * The Session choice of a new agent attempt (ADR 0030), one rule for the Session's notice, the next
 * step's preview, the Now block and the start dialog. The Runtime resolves what may be chosen; the
 * UI never derives it from the definitions.
 */

export function reuseSelection(entry: SessionReuseOption): SessionSelection {
  return { kind: 'reuse', sessionId: entry.sessionId };
}

/** The reuse option a selection names, when it names one. */
export function reuseOf(
  options: SessionOptions,
  selection: SessionSelection,
): SessionReuseOption | undefined {
  return selection.kind === 'reuse'
    ? options.reuse.find((entry) => entry.sessionId === selection.sessionId)
    : undefined;
}

/** Reasons that pass: the Session is only not continuable now. */
const TEMPORARY_REASONS: readonly SessionReuseOption['reason'][] = [
  'session-busy',
  'session-outcome-unknown',
  'provider-not-ready',
];

/** Whether the Session cannot be continued only for now: it stays a choice, and the default. */
export function temporarilyUnavailable(entry: SessionReuseOption): boolean {
  return !entry.available && TEMPORARY_REASONS.includes(entry.reason);
}

/** Whether no agent starts on the Session's provider now, with or without a reason the caller sees. */
export const providerHeld = ({ cause }: Pick<SessionReuseOption, 'cause'>): boolean =>
  cause === 'provider-limit' || cause === 'agent-unavailable';

/**
 * Whether the owner may select the Session: it can be continued now, or later. One whose provider is
 * held (its own limit stopped it) is no choice until that ends, which may take days.
 */
export function choosable(entry: SessionReuseOption): boolean {
  return entry.available || (temporarilyUnavailable(entry) && !providerHeld(entry));
}

/**
 * The Sessions a menu beside the main action names: the run's latest one and the preferred one, when
 * they can be continued now. The start dialog lists all of them.
 */
export function menuReuse(options: SessionOptions): readonly SessionReuseOption[] {
  return options.reuse.filter(
    (entry) => entry.available && (entry.source === 'current' || entry === preferredOf(options)),
  );
}

const preferredOf = (options: SessionOptions) => reuseOf(options, options.preferred);

/**
 * The Session that opens when the owner turns to the existing ones: the preferred one, else the
 * newest that can be continued now, else the newest that can be continued later.
 */
export function initialReuse(options: SessionOptions): SessionReuseOption | undefined {
  const preferred = preferredOf(options);

  return preferred && choosable(preferred)
    ? preferred
    : (options.reuse.find((entry) => entry.available) ?? options.reuse.find(choosable));
}

/**
 * The choice selected first when nothing was picked: the preferred one, also while it cannot be
 * continued only for now (it is said why, and nothing falls back to a new Session by itself). Only
 * when the preferred Session can never be continued: a new Session, else one that can be continued.
 */
export function initialSelection(options: SessionOptions): SessionSelection {
  const { preferred, canStartFresh } = options;
  const reuse = preferredOf(options);
  if (preferred.kind === 'fresh' ? canStartFresh : reuse !== undefined && choosable(reuse)) {
    return preferred;
  }

  if (canStartFresh) {
    return { kind: 'fresh' };
  }

  const other = initialReuse(options);

  return other ? reuseSelection(other) : preferred;
}
