import { executeGit } from '../../git/process';

/** The commit a full ref points at, or `undefined` when the repository has no such ref. */
export async function refCommit(root: string, ref: string): Promise<string | undefined> {
  const result = await executeGit(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  const commit = result.stdout.trim();

  return result.exitCode === 0 && commit !== '' ? commit : undefined;
}
