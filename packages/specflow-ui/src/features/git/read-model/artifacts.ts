import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';

/**
 * The chosen artifacts (paths relative to the Specification's folder, as Finish names them) that
 * are uncommitted files of the checkout. Finish warns about them; it never commits them.
 */
export function uncommittedArtifacts(
  state: Extract<CheckoutGitState, { git: 'on' }> | undefined,
  artifacts: readonly string[],
): readonly string[] {
  if (!state) {
    return [];
  }

  return artifacts.filter((artifact) =>
    state.files.some((file) => file.path === artifact || file.path.endsWith(`/${artifact}`)),
  );
}
