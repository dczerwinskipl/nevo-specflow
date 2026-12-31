import { createHash } from 'node:crypto';

import type { WorktreeChangedFile } from '@nevo/specflow-contracts/documents';
import type { BranchCommit } from '@nevo/specflow-engine';

import { DEMO_COMMITS, DEMO_UNCOMMITTED, type DemoCommit, type DemoFile } from './branch-contents';

export interface DemoFileChange {
  readonly file: WorktreeChangedFile & { readonly status: 'A' | 'M' };
  readonly patch: string;
}

export interface DemoBranchCommit {
  readonly sha: string;
  readonly subject: string;
  /** Hours before now, so the demo never grows old. */
  readonly age: number;
  readonly changes: readonly DemoFileChange[];
}

/** A branch of the demo project: its own commits since `base`, newest first, all of them pushed. */
export interface DemoBranch {
  readonly base: string;
  readonly head: string;
  readonly commits: readonly DemoBranchCommit[];
  readonly uncommitted: readonly DemoFileChange[];
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
/** Looks like the id of an object; there is none. */
const objectId = (text: string) => digest(text).slice(0, 40);

/** `integration`: the branch it was made from, which has not moved since. */
export function demoBranch(branch: string, integration: string): DemoBranch {
  const base = objectId(integration);

  return demoBranchOf(
    branch,
    base,
    branch === integration ? [] : (DEMO_COMMITS[branch] ?? []),
    DEMO_UNCOMMITTED[branch],
  );
}

/** The commit `subject` of `branch`, which names each of its commits differently. */
export const demoCommitId = (branch: string, subject: string): string =>
  objectId(`${branch} ${subject}`);

/** A branch with `commits`, newest first, on top of `base`. */
export function demoBranchOf(
  branch: string,
  base: string,
  own: readonly (DemoCommit & { readonly sha?: string })[],
  uncommitted: readonly DemoFile[] = [],
): DemoBranch {
  const commits = own.map(({ sha, subject, age, files }) => ({
    sha: sha ?? demoCommitId(branch, subject),
    subject,
    age,
    changes: files.map(changeOf),
  }));

  return {
    base,
    head: commits[0]?.sha ?? base,
    commits,
    uncommitted: uncommitted.map(changeOf),
  };
}

const HOUR = 60 * 60_000;

/** The commits of a branch as the reads of a branch list them at `now`. */
export const shownDemoCommits = (
  { base, commits }: Pick<DemoBranch, 'base' | 'commits'>,
  now: number,
): BranchCommit[] =>
  commits.map(({ sha, subject, age }, index) => ({
    sha,
    shortSha: sha.slice(0, 7),
    subject,
    author: { name: 'Ann', email: 'ann@example.com' },
    authoredAt: new Date(now - age * HOUR).toISOString(),
    parents: [commits[index + 1]?.sha ?? base],
    merge: false,
  }));

function changeOf({ path, change }: DemoFile): DemoFileChange {
  const isNew = typeof change === 'string';
  const hunks = isNew ? [{ at: 0, text: change.replace(/^/gmu, '+').slice(0, -1) }] : change;
  let additions = 0;
  let deletions = 0;
  let body = '';
  for (const { at, text } of hunks) {
    const lines = text.split('\n').slice(0, -1);
    const added = lines.filter((line) => line.startsWith('+')).length;
    const removed = lines.filter((line) => line.startsWith('-')).length;
    const kept = lines.length - added - removed;
    const start = isNew ? 1 : at + additions - deletions;
    body += `@@ -${at},${kept + removed} +${start},${kept + added} @@\n${text}`;
    additions += added;
    deletions += removed;
  }

  const [before, after] = [`before ${path}`, `after ${path}`].map((text) => objectId(text));
  const index = isNew
    ? `new file mode 100644\nindex 0000000..${after!.slice(0, 7)}\n--- /dev/null`
    : `index ${before!.slice(0, 7)}..${after!.slice(0, 7)} 100644\n--- a/${path}`;

  return {
    file: {
      path,
      status: isNew ? 'A' : 'M',
      additions,
      deletions,
      binary: false,
      ...(isNew ? {} : { oldMode: '100644' }),
      newMode: '100644',
      object: 'file',
      kind: 'code',
      content: digest(body),
    },
    patch: `diff --git a/${path} b/${path}\n${index}\n+++ b/${path}\n${body}`,
  };
}
