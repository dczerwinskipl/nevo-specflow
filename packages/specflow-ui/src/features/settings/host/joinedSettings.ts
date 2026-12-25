import type { Setting } from '@nevo/specflow-contracts/settings';

/** What SpecFlow would use of one setting without the local file, and without both files. */
const withoutLocal = <T>({ source, value, projectValue, defaultValue }: Setting<T>) =>
  source === 'local' ? (projectValue ?? defaultValue) : value;
const withoutFiles = <T>({ source, value, defaultValue }: Setting<T>) =>
  source === 'default' ? value : defaultValue;

/**
 * One setting for a value made of two. Its source is the strongest that sets either half. The value
 * of each weaker source is what SpecFlow would use without the ones above it, so a half that a source
 * does not set comes from the next one below, or is left out when none sets it; a source that sets
 * neither has none.
 */
export function joinedSettings<A, B, T>(
  first: Setting<A>,
  second: Setting<B>,
  value: T,
  join: (first: A | undefined, second: B | undefined) => T | undefined,
): Setting<T> {
  const parts = [first, second];
  const source =
    (['local', 'project'] as const).find((name) => parts.some((part) => part.source === name)) ??
    'default';
  const joined = (a: A | undefined, b: B | undefined) =>
    a === undefined && b === undefined ? undefined : join(a, b);
  const projectValue =
    source === 'local' &&
    parts.some((part) => part.source === 'project' || part.projectValue !== undefined)
      ? joined(withoutLocal(first), withoutLocal(second))
      : undefined;
  const defaultValue =
    source === 'default' ? undefined : joined(withoutFiles(first), withoutFiles(second));

  return {
    value,
    source,
    ...(projectValue === undefined ? {} : { projectValue }),
    ...(defaultValue === undefined ? {} : { defaultValue }),
  };
}
