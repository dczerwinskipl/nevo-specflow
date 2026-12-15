import { executeGitMutation } from '../../../git/mutation';
import { executeGit } from '../../../git/process';

/**
 * A successful Specification Close deletes the agents' discarded work of the Specification (ADR
 * 0037): the private refs `refs/nevo/discarded/<specId>/…` and `refs/nevo/restore-requested/<specId>/…`
 * the workflow's work operations write (`workflow/agent/work-snapshot/refs.ts`). A failed Close keeps
 * them. One `update-ref --stdin` transaction, each ref only while it holds the value listed. Never
 * throws: a ref left behind is still listed and can be dropped.
 */
export async function deleteDiscardedWorkRefs(root: string, specId: string): Promise<number> {
  try {
    const listed = await executeGit(root, [
      'for-each-ref',
      '--format=%(refname) %(objectname)',
      `refs/nevo/discarded/${specId}/`,
      `refs/nevo/restore-requested/${specId}/`,
    ]);
    const rows = listed.stdout.split('\n').filter((line) => line.includes(' '));
    if (listed.exitCode !== 0 || rows.length === 0) {
      return 0;
    }

    const result = await executeGitMutation(
      root,
      [
        '-c',
        'core.hooksPath=/dev/null',
        'update-ref',
        '-m',
        'nevo: specification closed',
        '--stdin',
      ],
      { stdin: rows.map((row) => `delete ${row}\n`).join('') },
    );

    return result.exitCode === 0 ? rows.length : 0;
  } catch {
    return 0;
  }
}
