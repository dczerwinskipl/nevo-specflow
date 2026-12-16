import type { BranchUpdateOperationView, ConflictKind } from '@nevo/specflow-engine';

/** How many conflict paths the brief names (the count is always whole). */
export const RESOLVER_BRIEF_PATHS = 200;

const KIND_HINT: Readonly<Record<ConflictKind, string>> = {
  content: 'both sides changed the text: merge the two versions and remove every conflict marker',
  binary: 'both sides changed a binary file: keep one version, or rebuild it from its source',
  'delete-modify':
    'one side deleted the file, the other changed it: keep the changed file or delete it',
  rename: 'a rename on one or both sides: keep the file under the path it should have',
};

/**
 * The message of a resolver Turn (Resolve with agent, #264): written by SpecFlow, never by the
 * agent's Session configuration. It names the conflicts with their kinds, what to do, what never to
 * do (the owner concludes the update) and how to report. The owner's note follows it.
 */
export function resolverBrief(operation: BranchUpdateOperationView, note?: string): string {
  const { conflicts, integration, branch } = operation;
  const named = conflicts.slice(0, RESOLVER_BRIEF_PATHS);
  const rest = conflicts.length - named.length;
  const lines = [
    '# Resolve the conflicts of a branch update',
    '',
    `SpecFlow is merging \`${integration.branch}\` (${integration.commit.slice(0, 12)}) into ` +
      `\`${branch}\`. Git stopped with ${String(conflicts.length)} conflicted ` +
      `${conflicts.length === 1 ? 'path' : 'paths'}. Resolve them in this checkout.`,
    '',
    '## Conflicts',
    '',
    ...named.map((entry) => `- \`${entry.path}\` (${entry.kind}): ${KIND_HINT[entry.kind]}`),
    ...(rest > 0 ? [`- and ${String(rest)} more: \`git status\` lists every one.`] : []),
    ...(conflicts.length === 0
      ? ['- Git reported conflicts but none are left unmerged; check the result and report.']
      : []),
    '',
    '## What to do',
    '',
    '- Edit each conflicted file to the result both sides need; keep the intent of both changes.',
    '- Build and run the tests that cover what you changed, and fix what the merge broke.',
    '- Change files outside the conflicts only when the build or the tests need it, and name them in your report.',
    '',
    '## Never do',
    '',
    '- `git commit`, `git merge --continue`, `git merge --abort`, `git reset`, `git stash` or `git checkout` of other commits.',
    '- `git add -A` or `git add .`: SpecFlow stages exactly the conflicts and the files the owner includes.',
    '- Continue or abort the update: the owner reviews your result and concludes it.',
    '',
    '## Report',
    '',
    'End with a short report: each conflicted path and how you resolved it, the files you changed ' +
      'outside the conflicts and why, what you built and tested with the result, and anything ' +
      'the owner must decide.',
  ];

  return note === undefined
    ? lines.join('\n')
    : [...lines, '', "## The owner's note", '', note].join('\n');
}
