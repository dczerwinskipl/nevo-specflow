/** The changed lines of one place in a file as Git shows them, from the line `at` of the old file. */
interface DemoHunk {
  readonly at: number;
  readonly text: string;
}

export interface DemoFile {
  readonly path: string;
  /** The text of a new file, or the places changed in one that was there. */
  readonly change: string | readonly DemoHunk[];
}

export interface DemoCommit {
  readonly subject: string;
  /** In hours. */
  readonly age: number;
  /** No file is in two commits of a branch: what they change together is these lists joined. */
  readonly files: readonly DemoFile[];
}

/** The commits of each branch, newest first. */
export const DEMO_COMMITS: Readonly<Record<string, readonly DemoCommit[]>> = {
  'feature/platform': [
    {
      subject: 'feat: admit queued Tasks again after a restart',
      age: 1,
      files: [
        {
          path: 'src/admission/admission.ts',
          change: [
            {
              at: 1,
              text: ` import type { TaskQueue } from './queue';
+import { restoreQueue } from './restart';
 
 /** Admits the queued Tasks, the oldest first, while there is room for another run. */
`,
            },
            {
              at: 18,
              text: `   }
 
-  start(): void {
+  async start(): Promise<void> {
+    await restoreQueue(this.#queue, this.#runs);
     this.#admitNext();
   }
 }
`,
            },
          ],
        },
        {
          path: 'src/admission/restart.ts',
          change: `import type { RunStore } from '../runs/store';
import type { TaskQueue } from './queue';

/** Puts back the Tasks that were admitted before a restart and had not started to run. */
export async function restoreQueue(queue: TaskQueue, runs: RunStore): Promise<void> {
  const waiting = await runs.withoutRunner();
  for (const { taskId, queuedAt } of waiting) {
    queue.add(taskId, queuedAt);
  }
}
`,
        },
      ],
    },
    {
      subject: 'test: cover the order of the queue',
      age: 4,
      files: [
        {
          path: 'src/admission/admission.test.ts',
          change: [
            {
              at: 36,
              text: `     expect(admitted()).toEqual(['task-1']);
   });
+
+  it('keeps the order of the queue after a restart', async () => {
+    const { admission, admitted, restart } = createAdmission({ room: 2 });
+    admission.queue('task-1');
+    admission.queue('task-2');
+
+    await restart();
+    await admission.start();
+
+    // The oldest first, as before the restart.
+    expect(admitted()).toEqual(['task-1', 'task-2']);
+  });
 });
`,
            },
          ],
        },
      ],
    },
    {
      subject: 'refactor: read the queue in one place',
      age: 26,
      files: [
        {
          path: 'src/admission/queue.ts',
          change: `/** The Tasks that wait for a run, the oldest first. */
export class TaskQueue {
  readonly #queuedAt = new Map<string, number>();

  add(taskId: string, queuedAt: number): void {
    this.#queuedAt.set(taskId, queuedAt);
  }

  next(): string | undefined {
    const [first] = [...this.#queuedAt].sort(([, a], [, b]) => a - b);

    return first?.[0];
  }
}
`,
        },
        {
          path: 'src/runs/runner.ts',
          change: [
            {
              at: 27,
              text: `   async #afterRun(taskId: string): Promise<void> {
     await this.#store.finish(taskId);
-    const waiting = await this.#store.queued();
-    const next = waiting.sort((a, b) => a.queuedAt - b.queuedAt)[0];
+    const next = this.#queue.next();
     if (next) {
-      await this.run(next.taskId);
+      await this.run(next);
     }
   }
`,
            },
          ],
        },
      ],
    },
  ],
  'feature/payments': [
    {
      subject: 'feat: hand over the evidence of a review',
      age: 1,
      files: [
        {
          path: 'src/review/handover.ts',
          change: `import type { Review } from './review';

export interface Handover {
  readonly verdict: Review['verdict'];
  /** What the verdict stands on: the checks that ran and the files that were read. */
  readonly evidence: readonly string[];
}

export function handOver({ verdict, checks, files }: Review): Handover {
  return { verdict, evidence: [...checks.map(({ name }) => name), ...files] };
}
`,
        },
        {
          path: 'src/review/review.ts',
          change: [
            {
              at: 8,
              text: ` export interface Review {
   readonly verdict: 'accepted' | 'returned';
+  readonly checks: readonly Check[];
+  readonly files: readonly string[];
   readonly note?: string;
 }
`,
            },
          ],
        },
      ],
    },
    {
      subject: 'docs: describe what a review leaves behind',
      age: 20,
      files: [
        {
          path: 'docs/review.md',
          change: `# Review

A review ends with a verdict and its evidence: the checks that ran and the files that were read. The next
step gets both, so nobody has to find them again.
`,
        },
      ],
    },
  ],
  'feature/localization': [
    {
      subject: 'docs: add Localization and account preferences',
      age: 3,
      files: [
        {
          path: 'docs/account-preferences.md',
          change: `# Account preferences

- The language of the interface follows the browser until it is chosen.
- Dates and numbers follow the language.
`,
        },
      ],
    },
  ],
  'spec/architecture': [
    {
      subject: 'feat: one package for every platform',
      age: 2,
      files: [
        {
          path: 'packages/cli/package.json',
          change: [
            {
              at: 2,
              text: `   "name": "@acme/app",
   "version": "1.4.0",
-  "os": ["linux", "darwin"],
+  "os": ["linux", "darwin", "win32"],
   "type": "module",
   "bin": { "acme": "dist/bin.js" },
`,
            },
          ],
        },
        {
          path: 'packages/cli/src/platform.ts',
          change: `import { homedir } from 'node:os';
import { join } from 'node:path';

/** Where the application keeps its files on this platform. */
export function dataDirectory(): string {
  return process.platform === 'win32'
    ? join(process.env.LOCALAPPDATA ?? homedir(), 'acme')
    : join(homedir(), '.local', 'share', 'acme');
}
`,
        },
      ],
    },
    {
      subject: 'build: bundle the Runtime with its UI',
      age: 27,
      files: [
        {
          path: 'packages/cli/build.mjs',
          change: [
            {
              at: 11,
              text: ` await bundle({ entry: 'src/bin.ts', outfile: 'dist/bin.js' });
-// The UI is installed as a package of its own.
+await cp('../ui/dist', 'dist/ui', { recursive: true });
`,
            },
          ],
        },
      ],
    },
    {
      subject: 'docs: choose how the package is installed',
      age: 50,
      files: [
        {
          path: 'docs/packaging.md',
          change: `# Packaging

One npm package holds the command line, the Runtime and the UI. It is installed with one command on every
platform, and no part can have another version than the rest.
`,
        },
      ],
    },
  ],
};

/** What stands uncommitted in the checkout of a branch. */
export const DEMO_UNCOMMITTED: Readonly<Record<string, readonly DemoFile[]>> = {
  'feature/payments': [
    {
      path: 'src/review/handover.test.ts',
      change: `import { expect, it } from 'vitest';

import { handOver } from './handover';

it('hands over the checks and the files of a review', () => {
  const review = {
    verdict: 'accepted',
    checks: [{ name: 'Unit tests' }],
    files: ['src/review/review.ts'],
  } as const;

  expect(handOver(review).evidence).toEqual(['Unit tests', 'src/review/review.ts']);
});
`,
    },
    {
      path: 'src/review/report.ts',
      change: [
        {
          at: 14,
          text: ` export function reportOf(review: Review): string {
-  return \`Verdict: \${review.verdict}\`;
+  const { verdict, evidence } = handOver(review);
+
+  return [\`Verdict: \${verdict}\`, ...evidence.map((item) => \`- \${item}\`)].join('\\n');
 }
`,
        },
      ],
    },
  ],
};
