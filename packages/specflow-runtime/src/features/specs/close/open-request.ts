import {
  readBranchComparison,
  type MergedChange,
  type PublicClosePreview,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

/**
 * The pull request of a Specification's branch into its integration branch that is still open, as the
 * host said last. Never rejects.
 */
export type OpenChangeRequestOf = (
  specId: string,
) => Promise<{ readonly number: number; readonly url: string } | undefined>;

/**
 * The one a Close through a pull request closes: all of the work of the branch is in the integration
 * branch. While that is not proved, the pull request is the way to get it there.
 */
export async function requestToClose(
  engine: SpecFlowEngine,
  { via, specId }: PublicClosePreview,
  merged: readonly MergedChange[],
  openChangeRequest: OpenChangeRequestOf | undefined,
): ReturnType<OpenChangeRequestOf> {
  const open = via === undefined ? undefined : await openChangeRequest?.(specId);
  if (open === undefined) {
    return undefined;
  }

  const compared = await readBranchComparison(engine, specId, merged).catch(() => undefined);

  return compared?.integration.state === 'integrated' ? open : undefined;
}
