import type { Setting } from '@nevo/specflow-contracts/settings';

/** What the project alone says of one setting: nothing where only the host sets it. */
const projectPart = <T>({ source, value, projectValue }: Setting<T>): T | undefined =>
  source === 'local' ? projectValue : value;

/**
 * One source for a value made of two settings: the host's when it sets either of them. The
 * project's own value is there when the host wins over a part of it, made only of the parts the
 * project has: a part that only the host sets is absent, never the host's.
 */
export function joinedSettings<A, B, T>(
  first: Setting<A>,
  second: Setting<B>,
  value: T,
  project: (first: A | undefined, second: B | undefined) => T,
): Setting<T> {
  const parts = [first, second];
  const source =
    (['local', 'project'] as const).find((name) => parts.some((part) => part.source === name)) ??
    'default';

  return parts.some((part) => part.projectValue !== undefined)
    ? { value, source, projectValue: project(projectPart(first), projectPart(second)) }
    : { value, source };
}
