/**
 * The dispositions of an agent's uncommitted work at a suspension (#328), and the rule by which a
 * workflow definition's `work.delegated` applies one without the owner. The one place the rule
 * lives: the finalize applies it, the agent's finish answer and step context report it.
 */

/** What happens to an agent's uncommitted work when its attempt suspends. */
export type SuspensionWork = 'commit' | 'set-aside' | 'discard';

/**
 * The disposition the definition applies without the owner (`work.delegated`) for an escalating
 * proposal, `undefined` when the owner decides: the agent's explicit `proposed` one if delegated;
 * without one, the delegated set's only one of `commit` and `set-aside`. `discard` is never
 * implicit: only an explicit `--work discard` the definition delegates applies it.
 */
export function delegatedWorkOf(
  delegated: readonly SuspensionWork[] | undefined,
  proposed: SuspensionWork | undefined,
): SuspensionWork | undefined {
  const set = delegated ?? [];
  if (proposed !== undefined) {
    return set.includes(proposed) ? proposed : undefined;
  }

  const implicit = set.filter((work) => work !== 'discard');

  return implicit.length === 1 ? implicit[0] : undefined;
}
