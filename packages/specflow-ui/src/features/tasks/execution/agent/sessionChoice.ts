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

export function sameSelection(a: SessionSelection, b: SessionSelection): boolean {
  return a.kind === 'fresh'
    ? b.kind === 'fresh'
    : b.kind === 'reuse' && a.sessionId === b.sessionId;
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

/** Reasons a Session cannot be continued that pass: it may be continued again in a moment. */
const TRANSIENT_REASONS: readonly string[] = ['session-busy', 'provider-not-ready'];

/**
 * The Sessions this UI can name ("Latest session", "Earlier session"): the run's latest one and the
 * preferred one. The Runtime lists every Session the step may continue; choosing among all of them
 * needs the list the start dialog does not have yet.
 */
function nameable(options: SessionOptions): readonly SessionReuseOption[] {
  return options.reuse.filter(
    (entry) =>
      entry.source === 'current' || sameSelection(options.preferred, reuseSelection(entry)),
  );
}

/**
 * The Sessions offered to continue: those that can be continued now, and the preferred one while it
 * cannot only for now (busy, its provider not ready: its reason is said, and nothing falls back to a
 * new Session on its own). A Session that can never be continued (not the role's own, its provider
 * not allowed, gone) is not offered at all, nor is one that is not preferred and cannot be
 * continued now. An explicit choice the owner made is kept by the start dialog itself.
 */
export function shownReuse(options: SessionOptions): readonly SessionReuseOption[] {
  return nameable(options).filter(
    (entry) =>
      entry.available ||
      (sameSelection(options.preferred, reuseSelection(entry)) &&
        entry.reason !== undefined &&
        TRANSIENT_REASONS.includes(entry.reason)),
  );
}

export function reuseSelection(entry: SessionReuseOption): SessionSelection {
  return { kind: 'reuse', sessionId: entry.sessionId };
}

/**
 * How a Session to continue is named: `here` the Session the owner looks at; otherwise `earlier`,
 * or `latest` for the run's latest Session when an earlier one is offered beside it.
 */
export type ReuseName = 'here' | 'latest' | 'earlier';

export function reuseName(
  options: SessionOptions,
  entry: SessionReuseOption,
  viewedSessionId: string | undefined,
): ReuseName {
  if (entry.sessionId === viewedSessionId) {
    return 'here';
  }

  return entry.source === 'current' &&
    shownReuse(options).some(
      (other) => other.sessionId !== entry.sessionId && other.sessionId !== viewedSessionId,
    )
    ? 'latest'
    : 'earlier';
}

/** The offered Sessions that can be continued now. */
export function availableReuse(options: SessionOptions): readonly SessionReuseOption[] {
  return nameable(options).filter((entry) => entry.available);
}

/**
 * Whether the workflow's preferred Session can be continued now. A preferred Session that cannot
 * is said, and starting a new one instead is the owner's explicit choice (ADR 0030 decision 3).
 */
export function preferredUsable(options: SessionOptions): boolean {
  const { preferred } = options;

  return preferred.kind === 'fresh'
    ? options.canStartFresh
    : availableReuse(options).some((entry) => entry.sessionId === preferred.sessionId);
}

/**
 * The choice selected first when nothing was picked: the preferred one when it can start; else a
 * new Session; else the first Session that can be continued; else the preferred one (said as
 * blocked). Never a choice that cannot start while another can.
 */
export function initialSelection(options: SessionOptions): SessionSelection {
  if (preferredUsable(options)) {
    return options.preferred;
  }

  if (options.canStartFresh) {
    return { kind: 'fresh' };
  }

  const first = availableReuse(options)[0];

  return first ? reuseSelection(first) : options.preferred;
}
