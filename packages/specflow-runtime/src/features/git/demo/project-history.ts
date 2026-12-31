import {
  demoBranch,
  demoBranchOf,
  demoCommitId,
  type DemoBranch,
  type DemoCommit,
  type DemoFile,
} from '../../specs';
import { commitId, DEMO_PROJECT_BRANCHES, type DemoProjectBranch } from './project-branches';

/**
 * The commits behind the branches of `project-branches.ts`: as many as it counts, with its subjects and
 * ages. Whatever the demo says of such a branch, here or at the host, is read from them.
 */

/** What a branch of the demo that was pushed has there besides the commits it counts. */
const PUSHED = 2;
/** How many commits an uncountable history has. */
const UNCOUNTED = 30_000;
/** The older commits of a very long history show no file. */
const WITH_FILES = 12;
/** Between two commits of a branch, in hours. */
const STEP = 3;

const SHARED = 'docs/writing.md';
const SHARED_CONFLICT = `diff --git a/${SHARED} b/${SHARED}
--- a/${SHARED}
+++ b/${SHARED}
@@ -3,4 +3,8 @@
 ## Messages of errors
 
+<<<<<<< HEAD
 Say what happened, then what to do. One sentence each.
+=======
+Say what to do first. Leave out what nobody can act on.
+>>>>>>> develop
 
`;

/** The files a merge would stop at, as it would leave them. */
export const DEMO_CONFLICTS: ReadonlyMap<string, string> = new Map([[SHARED, SHARED_CONFLICT]]);

const inShared = (added: string): DemoFile => ({
  path: SHARED,
  change: [
    {
      at: 3,
      text: ` ## Messages of errors
 
-Say what happened.
+${added}
 
`,
    },
  ],
});

/** What is written by hand, because a page is about it. */
const WRITTEN: Readonly<Record<string, readonly DemoFile[]>> = {
  'docs/style-guide': [inShared('Say what happened, then what to do. One sentence each.')],
};

const UNCOMMITTED: Readonly<Record<string, readonly DemoFile[]>> = {
  'docs/style-guide': [
    {
      path: 'docs/examples/errors.md',
      change: `# Examples

- The file is too large. Choose one under 10 MB.
- The queue is full. Try again in a minute.
`,
    },
    {
      path: 'docs/index.md',
      change: [
        {
          at: 8,
          text: ` - [Writing](writing.md)
+- [Examples of errors](examples/errors.md)
 - [Colours](colours.md)
`,
        },
      ],
    },
  ],
  // Where its rebase stopped.
  'feature/keyboard-navigation': [
    {
      path: 'src/list/list.ts',
      change: [
        {
          at: 21,
          text: `   onKeyDown(event: KeyboardEvent): void {
-    this.select(event.key);
+    this.move(event.key === 'ArrowDown' ? 1 : -1);
   }
`,
        },
      ],
    },
  ],
};

const kindOf = ({ subject }: DemoProjectBranch) => /^[a-z]+/u.exec(subject)![0];
const topicOf = ({ name }: DemoProjectBranch) => name.slice(name.lastIndexOf('/') + 1);

const isPublished = ({ remote }: DemoProjectBranch): boolean => remote === 'published';

const unpushedOf = ({ unpushed }: DemoProjectBranch) =>
  'count' in unpushed ? unpushed.count : UNCOUNTED;

const lengthOf = (branch: DemoProjectBranch) =>
  unpushedOf(branch) + (isPublished(branch) ? PUSHED : 0);

/** Each one of a branch is different, as its id is made from it. */
function subjectAt(branch: DemoProjectBranch, index: number): string {
  if (index === 0) {
    return branch.subject;
  }

  const words = topicOf(branch).replaceAll('-', ' ');
  const age = lengthOf(branch) - index;
  const steps = [
    `test: cover ${words}`,
    `refactor: take ${words} out of the page`,
    `docs: describe ${words}`,
  ];

  return age === 1
    ? `chore: start with ${words}`
    : (steps[index - 1] ?? `chore: ${words}, step ${age}`);
}

/** A file of its own for each commit, so no file is in two of them. */
function filesAt(branch: DemoProjectBranch, index: number): readonly DemoFile[] {
  const topic = topicOf(branch);
  const written = index === 0 ? WRITTEN[branch.name] : undefined;
  if (written || index >= WITH_FILES) {
    return written ?? [];
  }

  const words = topic.replaceAll('-', ' ');
  if (kindOf(branch) !== 'feat' && kindOf(branch) !== 'fix') {
    return [
      {
        path: `docs/${topic}/part-${index}.md`,
        change: `# ${words}\n\nWhat part ${index} is about.\n`,
      },
    ];
  }

  switch (index) {
    case 0:
      return [
        {
          path: `src/${topic}/${topic}.ts`,
          change: `/** ${branch.subject} */
export function apply(input: readonly string[]): string[] {
  return input.map((line) => line.trim()).filter((line) => line !== '');
}
`,
        },
        {
          path: `src/${topic}/index.ts`,
          change: [
            {
              at: 1,
              text: ` export { Page } from './page';
-export { trimmed } from './page';
+export { apply } from './${topic}';
`,
            },
          ],
        },
      ];
    case 1:
      return [
        {
          path: `src/${topic}/${topic}.test.ts`,
          change: `import { expect, it } from 'vitest';

import { apply } from './${topic}';

it('leaves out what is empty', () => {
  expect(apply([' a ', ' '])).toEqual(['a']);
});
`,
        },
      ];
    default:
      return [
        {
          path: `src/${topic}/step-${index}.ts`,
          change: `export const step${index} = '${words}';\n`,
        },
      ];
  }
}

const commitsOf = (branch: DemoProjectBranch): DemoCommit[] =>
  Array.from({ length: lengthOf(branch) }, (_, index) => ({
    subject: subjectAt(branch, index),
    age: branch.age + index * STEP,
    files: filesAt(branch, index),
  }));

const idAt = (branch: DemoProjectBranch, index: number): string =>
  demoCommitId(branch.name, subjectAt(branch, index));

export const headOf = (branch: DemoProjectBranch): string => idAt(branch, 0);

/** The commit the remote has the branch at; `undefined`: it has no such branch. */
export const remoteHeadOf = (branch: DemoProjectBranch): string | undefined =>
  isPublished(branch) ? idAt(branch, unpushedOf(branch)) : undefined;

/** How many commits the branch got after the one that was merged; `undefined`: that one is not here. */
export const sinceMergeOf = ({ merged }: DemoProjectBranch): number | undefined =>
  merged === undefined || merged.head === 'not-here' ? undefined : merged.head === 'same' ? 0 : 2;

/** The commit that was merged, of a branch that was. */
export function mergedHeadOf(branch: DemoProjectBranch): string {
  const since = sinceMergeOf(branch);

  return since === undefined ? commitId(`${branch.name} merged`) : idAt(branch, since);
}

export const mergeCommitOf = ({ name }: DemoProjectBranch, integration: string): string =>
  commitId(`${name} in ${integration}`);

/** The age of the merge that is at `position` in the history of the integration branch. */
const mergeAge = (position: number) => 73 + position * STEP;

/** What was merged into the integration branch, the newest first. */
const MERGED = DEMO_PROJECT_BRANCHES.filter(
  ({ merged }) => merged !== undefined && merged.base === undefined,
).sort((a, b) => b.merged!.number - a.merged!.number);

/** Hours since `branch` was merged, wherever that was. */
export const mergedAgo = (branch: DemoProjectBranch): number =>
  branch.merged?.base === undefined ? mergeAge(MERGED.indexOf(branch) + 1) : branch.age - 1;

/** `make` once for each `key`: the history of the demo never changes, and one has 30,000 commits. */
function once<Args extends readonly [string, ...unknown[]], T>(
  make: (...args: Args) => T,
  keyOf: (...args: Args) => string,
): (...args: Args) => T {
  const made = new Map<string, T>();

  return (...args) => {
    const key = keyOf(...args);
    const found = made.get(key) ?? make(...args);
    made.set(key, found);

    return found;
  };
}

/** The integration branch at the remote: a squash commit for each merge, and one that was pushed. */
export const demoIntegration = once(
  (integration: string): DemoBranch =>
    demoBranchOf(integration, commitId(`${integration} before`), [
      {
        sha: demoBranch(integration, integration).head,
        subject: 'docs: write for who reads it for the first time',
        age: 8,
        files: [inShared('Say what to do first. Leave out what nobody can act on.')],
      },
      ...MERGED.map((branch, index) => ({
        sha: mergeCommitOf(branch, integration),
        subject: `${branch.subject} (#${branch.merged!.number})`,
        age: mergeAge(index + 1),
        files: commitsOf(branch)
          .slice(sinceMergeOf(branch) ?? 0)
          .flatMap(({ files }) => files),
      })),
    ]),
  (integration) => integration,
);

const START_PAGE: DemoFile = {
  path: 'src/start/page.ts',
  change: [
    {
      at: 4,
      text: ` export const title = 'Start';\n-export const lead = 'Chose a project';\n+export const lead = 'Choose a project';\n`,
    },
  ],
};
const ARCHIVED: DemoFile = {
  path: 'specs/archive/help-center/overview.md',
  change: '# Help center\n\nQuestions people ask about a booking, answered on one page.\n',
};

/** The commits somebody made on the integration branch here, and never pushed. */
export const demoLocalIntegration = once(
  (integration: string): DemoBranch =>
    demoBranchOf(integration, demoIntegration(integration).head, [
      { subject: 'fix: a typing mistake in the start page', age: 3, files: [START_PAGE] },
      { subject: 'archive(spec): help-center', age: 5, files: [ARCHIVED] },
    ]),
  (integration) => integration,
);

/** A branch of `project-branches.ts`, made from the newest commit of the integration branch then. */
export const demoProjectBranch = once(
  (_name: string, branch: DemoProjectBranch, integration: string): DemoBranch => {
    const commits = commitsOf(branch);
    const line = demoIntegration(integration);
    const start = line.commits.find(({ age }) => age >= commits.at(-1)!.age);

    return demoBranchOf(branch.name, start?.sha ?? line.base, commits, UNCOMMITTED[branch.name]);
  },
  (name, _branch, integration) => `${name} ${integration}`,
);
