import { SessionLimits } from '@nevo/specflow-contracts/sessions';
import {
  integrationName,
  type BranchUpdateOperationView,
  type ConflictKind,
} from '@nevo/specflow-engine';

/** How many conflict paths the brief names at most (the count is always whole). */
export const RESOLVER_BRIEF_PATHS = 200;
/** How many incoming commits the brief lists at most. */
export const RESOLVER_BRIEF_COMMITS = 20;
/**
 * The bytes the listed paths may take: the whole brief, with the owner's note (at most 8000
 * characters), stays well under a Turn message's limit.
 */
const PATH_LIST_BYTES = Math.floor(SessionLimits.messageBytes / 2);

const KIND_HINT: Readonly<Record<ConflictKind, string>> = {
  content: 'both sides changed the text: merge the two versions and remove every conflict marker',
  binary: 'both sides changed a binary file: keep one version, or rebuild it from its source',
  'delete-modify':
    'one side deleted the file, the other changed it: keep the changed file or delete it',
  rename: 'a rename on one or both sides: keep the file under the path it should have',
};

/** What the brief says beyond the update itself, read when the Turn starts. */
export interface ResolverBriefContext {
  /** The Specification's own directory (`specs/active/<slug>`), when known. */
  readonly specDirectory?: string;
  /** The newest incoming commits (`H..T`), newest first, and how many there are in all. */
  readonly incoming: readonly { readonly shortSha: string; readonly subject: string }[];
  readonly incomingTotal: number;
}

const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');

const TAKEN_BACK = {
  keep: ' It took some of that work back since: the owner decided to keep it on this branch.',
  remove:
    ' It took some of that work back since: the owner decided to remove it from this branch too.',
} as const;

/** What both sides are compared with. */
function baseLine({ base, bridge, merged }: BranchUpdateOperationView, target: string): string {
  const last = merged?.changes.at(-1);
  if (last !== undefined) {
    return (
      `- \`${target}\` already contains the work of this branch up to ` +
      `${last.headCommit.slice(0, 12)}, merged there as ${last.mergeCommit.slice(0, 12)}. ` +
      `Do not add it a second time.${merged?.takenBack ? TAKEN_BACK[merged.takenBack] : ''}`
    );
  }

  return base === 'git' || bridge === undefined
    ? "- Base: Git's merge base of H and T."
    : `- Base: the start point ${bridge.startCommit.slice(0, 12)}. The owner asserted that ` +
        `\`${target}\` already contains the work before it, so the merge compares ` +
        'from there; a file of that earlier work takes the integration branch version.';
}

/**
 * The message of a resolver Turn (Resolve with agent, #264, ADR 0038 D8): written by SpecFlow, never
 * by the agent's Session configuration. It names the update (H, T, the base mode and what comes in),
 * the Specification, the conflicts with their kinds (capped: the rest are the unmerged paths
 * `git status` shows), what to do, what never to do (the owner concludes the update) and how to
 * report. The owner's note follows it.
 */
export function resolverBrief(
  operation: BranchUpdateOperationView,
  note?: string,
  context: ResolverBriefContext = { incoming: [], incomingTotal: 0 },
): string {
  const { conflicts, integration, branch, head } = operation;
  const target = integrationName(integration);
  const named: string[] = [];
  let used = 0;
  for (const entry of conflicts.slice(0, RESOLVER_BRIEF_PATHS)) {
    const line = `- \`${entry.path}\` (${entry.kind}): ${KIND_HINT[entry.kind]}`;
    used += bytes(line) + 1;
    if (used > PATH_LIST_BYTES) {
      break;
    }

    named.push(line);
  }

  const rest = conflicts.length - named.length;
  const incomingRest = context.incomingTotal - context.incoming.length;
  const lines = [
    '# Resolve the conflicts of a branch update',
    '',
    `SpecFlow is merging \`${target}\` at ${integration.commit.slice(0, 12)} (T) into ` +
      `\`${branch}\` at ${head.slice(0, 12)} (H). Git stopped with ${String(conflicts.length)} ` +
      `conflicted ${conflicts.length === 1 ? 'path' : 'paths'}. Resolve them in this checkout.`,
    '',
    '## The update',
    '',
    baseLine(operation, target),
    ...(context.specDirectory !== undefined
      ? [
          `- The Specification: \`${context.specDirectory}/\` (its overview and decision documents ` +
            'say what this branch is for).',
        ]
      : []),
    `- Incoming from \`${target}\`` +
      (context.incomingTotal > 0
        ? ` (${String(context.incomingTotal)} ${context.incomingTotal === 1 ? 'commit' : 'commits'}, newest first):`
        : ':'),
    ...context.incoming.map((commit) => `  - ${commit.shortSha} ${commit.subject}`),
    ...(incomingRest > 0
      ? [`  - and ${String(incomingRest)} more: \`git log HEAD..MERGE_HEAD\` lists them.`]
      : []),
    '',
    '## Conflicts',
    '',
    ...named,
    ...(rest > 0
      ? [
          `- and ${String(rest)} more: they are the unmerged paths \`git status\` lists ` +
            '(`both modified`, `deleted by us`, ...).',
        ]
      : []),
    ...(conflicts.length === 0
      ? ['- Git reported conflicts but none are left unmerged; check the result and report.']
      : []),
    '',
    '## What to do',
    '',
    '- Edit each conflicted file to the result both sides need; keep the intent of both changes.',
    "- Follow the repository's agent instructions (`AGENTS.md`) for how to build and test.",
    '- Build and run the tests that cover what you changed, and fix what the merge broke.',
    '- Change files outside the conflicts only when the build or the tests need it, and name them in your report.',
    '',
    '## Never do',
    '',
    '- Stage or unstage anything: no `git add` (of any path), `git rm`, `git restore --staged`. ' +
      'SpecFlow stages exactly the conflicts and the files the owner includes.',
    '- `git commit`, `git merge --continue`, `git merge --abort`, `git merge --quit`, `git reset`, ' +
      '`git stash`, `git pull`, `git switch` or `git checkout` of another branch or commit.',
    '- `git push`: the owner publishes the branch.',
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
