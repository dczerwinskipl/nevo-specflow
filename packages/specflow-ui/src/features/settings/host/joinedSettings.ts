import type { Setting } from '@nevo/specflow-contracts/settings';

/** What SpecFlow would use of one setting without the local file, and without both files. */
const withoutLocal = <T>({ source, value, projectValue, defaultValue }: Setting<T>) =>
  source === 'local' ? (projectValue ?? defaultValue) : value;
const withoutFiles = <T>({ source, value, defaultValue }: Setting<T>) =>
  source === 'default' ? value : defaultValue;

type Parts<V extends readonly unknown[]> = { readonly [K in keyof V]: Setting<V[K]> };
type Halves<V extends readonly unknown[]> = { [K in keyof V]: V[K] | undefined };

/**
 * One setting for a value made of several. Its source is the strongest that sets any part. The value
 * of each weaker source is what SpecFlow would use without the ones above it, so a part that a source
 * does not set comes from the next one below, or is left out when none sets it; a source that sets no
 * part has none. A project value the Runtime refused makes the project's whole value refused.
 */
export function joinedSettings<V extends readonly unknown[], T>(
  parts: Parts<V>,
  value: T,
  join: (...values: Halves<V>) => T | undefined,
): Setting<T> {
  const all = parts as readonly Setting<unknown>[];
  const source =
    (['local', 'project'] as const).find((name) => all.some((part) => part.source === name)) ??
    'default';
  const joined = (of: (part: Setting<unknown>) => unknown) => {
    const values = all.map(of);

    return values.every((entry) => entry === undefined)
      ? undefined
      : join(...(values as Halves<V>));
  };

  const projectRefused = all.some((part) => part.projectRefused);
  const projectValue =
    source === 'local' &&
    !projectRefused &&
    all.some((part) => part.source === 'project' || part.projectValue !== undefined)
      ? joined(withoutLocal)
      : undefined;
  const defaultValue = source === 'default' ? undefined : joined(withoutFiles);

  return {
    value,
    source,
    ...(projectRefused ? { projectRefused } : {}),
    ...(projectValue === undefined ? {} : { projectValue }),
    ...(defaultValue === undefined ? {} : { defaultValue }),
  };
}
