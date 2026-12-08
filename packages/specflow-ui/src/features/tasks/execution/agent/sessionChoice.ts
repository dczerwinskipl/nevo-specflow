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

/**
 * The Sessions offered to continue: those that can be continued now, and the preferred one even
 * when it cannot (its reason is said, and nothing falls back to a new Session on its own). A Session
 * the role may never continue, and one that is not preferred and cannot be continued now, is not
 * offered at all.
 */
export function shownReuse(options: SessionOptions): readonly SessionReuseOption[] {
  return options.reuse.filter(
    (entry) => entry.available || sameSelection(options.preferred, reuseSelection(entry)),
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
