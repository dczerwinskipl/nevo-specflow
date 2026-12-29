import { executeGit } from '../../git/process';
import { askFixed, isCommitId } from './fixed-answers';

/** The commit `ref` names, or `undefined` when the repository has no such ref. */
export async function refCommit(root: string, ref: string): Promise<string | undefined> {
  const args = ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`];
  // Of a parent too: Git does not remove it while its child stays.
  const id = ref.replace(/\^$/u, '');
  const result = await (isCommitId(id)
    ? askFixed(root, {
        args,
        revisions: [ref],
        isAnswer: ({ exitCode }) => exitCode === 0,
        present: id,
      })
    : executeGit(root, args));
  const commit = result.stdout.trim();

  return result.exitCode === 0 && commit !== '' ? commit : undefined;
}
