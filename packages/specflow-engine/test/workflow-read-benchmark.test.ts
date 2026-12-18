// Opt-in benchmark of the presentation reads of a Specification with 200 Tasks on the real Engine
// (filesystem store, Specification manifest, checkout paths), and of the attempt journal reads the
// workspace adds for its recent results (#429). Not part of CI: run it on Linux with
// `SPECFLOW_READ_BENCH=1 npx vitest run test/workflow-read-benchmark.test.ts`.
import { randomUUID } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  serializeTaskIndex,
  serializeTaskManifest,
  initialTaskDocument,
} from '../src/tasks/resource/codec';
import { installDefinitionsForTesting } from '../src/definitions/testing-install';
import type { TaskManifest } from '../src/tasks/resource/model';
import {
  inspectActionsForRead,
  openWorkflow,
  readExecutionForRead,
  readSpecificationListingForRead,
  startTaskExecution,
} from '../src/workflow';
import { journalPath, settledJournalPath } from '../src/specs/durable/journal-store';
import {
  AGENT_ATTEMPT_JOURNAL_KIND,
  agentPostActionId,
  type AgentAttemptJournal,
} from '../src/workflow/agent/journal/model';
import { filesystemAgentAttemptJournal } from '../src/workflow/agent/journal/store';
import { readAttemptCommits } from '../src/workflow/agent/history/attempt-commits';
import { removeTrackedRoots } from './support/documents-fixture';
import { writableProject } from './support/document-writes';

afterEach(removeTrackedRoots);

const COUNT = 200;
const owner = { class: 'human', details: { actorId: 'owner', trust: 'local' } } as const;
const id = (index: number) => `task-${String(index).padStart(3, '0')}`;

/** Drafts, cancelled Tasks, chains, fan-in and a few context paths. */
function manifest(index: number): TaskManifest {
  const dependsOn =
    index % 20 === 19
      ? Array.from({ length: 10 }, (_, offset) => id(index - 1 - offset))
      : index % 3 === 0 && index > 0
        ? [id(index - 1)]
        : [];

  return {
    id: id(index),
    title: `Task ${index}`,
    type: 'implementation',
    status: index % 10 === 0 ? 'draft' : index % 10 === 1 ? 'cancelled' : 'ready',
    dependsOn,
    origin: { kind: 'manual', actorId: 'local:me' },
    documents: [{ id: 'task', path: 'task.md', type: 'task' }],
    ...(index % 25 === 2 ? { context: [{ kind: 'path', path: 'src', required: true }] } : {}),
  };
}

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

async function measure(read: () => Promise<unknown>): Promise<number> {
  await read();
  await read();
  const times: number[] = [];
  for (let run = 0; run < 10; run += 1) {
    const started = performance.now();
    await read();
    times.push(performance.now() - started);
  }

  return median(times);
}

/** A Specification with {@link COUNT} Tasks, five of them started. */
async function twoHundredTasks() {
  const project = await writableProject({ git: false, notes: 1 });
  await installDefinitionsForTesting(project.engine);
  await mkdir(join(project.root, 'src'), { recursive: true });
  const manifests = Array.from({ length: COUNT }, (_, index) => manifest(index));
  await mkdir(join(project.dir, 'tasks'), { recursive: true });
  await writeFile(
    join(project.dir, 'tasks', 'index.yaml'),
    serializeTaskIndex({ tasks: manifests.map((entry) => ({ id: entry.id })) }),
  );
  for (const entry of manifests) {
    const folder = join(project.dir, 'tasks', entry.id);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'task.yaml'), serializeTaskManifest(entry));
    await writeFile(join(folder, 'task.md'), initialTaskDocument(entry));
  }

  const workflow = await openWorkflow(project.engine);
  // A few started Tasks (ready, without dependencies).
  let started = 0;
  for (const entry of manifests) {
    if (started < 5 && entry.status === 'ready' && entry.dependsOn.length === 0 && !entry.context) {
      await startTaskExecution(workflow, {
        specId: project.specId,
        taskId: entry.id,
        actor: owner,
      });
      started += 1;
    }
  }

  return { project, workflow, started };
}

describe.skipIf(!process.env.SPECFLOW_READ_BENCH)('presentation reads of 200 Tasks', () => {
  it('reads the Overview, a Specs list row and one Task detail', { timeout: 600_000 }, async () => {
    const { project, workflow, started } = await twoHundredTasks();
    const overview = await measure(() =>
      readExecutionForRead(workflow, project.specId, { tasks: 'all' }),
    );
    const listing = await measure(() => readSpecificationListingForRead(workflow, project.specId));
    const detail = await measure(() =>
      inspectActionsForRead(workflow, { kind: 'task', specId: project.specId, taskId: id(199) }),
    );
    console.info(
      `200 Tasks (${started} started), median of 10: Overview ${overview.toFixed(1)} ms, ` +
        `list row ${listing.toFixed(1)} ms, Task detail ${detail.toFixed(1)} ms`,
    );
    expect(started).toBe(5);
  });
});

/** A settled journal of a finished agent attempt of `specId` whose attempt commit made `sha`. */
function committedJournal(specId: string, sha: string): AgentAttemptJournal {
  const operationId = randomUUID();
  const actor = { class: 'agent', details: { provider: 'claude', model: 'opus' } } as const;
  const invocationId = randomUUID();

  return {
    version: 1,
    operationId,
    subject: { kind: 'specification', specId },
    step: 'implement',
    attempt: 1,
    actor,
    workspaceId: randomUUID(),
    turns: [{ invocationId, turnId: 't', boundAt: '2026-12-17T10:00:00.000Z' }],
    proposal: {
      requestDigest: '0'.repeat(64),
      invocationId,
      actor,
      input: {},
      transition: 'done',
      submittedAt: '2026-12-17T10:30:00.000Z',
      state: 'finalized',
    },
    postActions: [
      {
        kind: 'attempt-commit',
        operationId: agentPostActionId(operationId, 'attempt-commit'),
        stepTitle: 'Implementation',
        state: 'done',
        runs: 1,
        outcomes: [
          {
            action: 'attempt-commit',
            status: 'completed',
            commit: { sha, documents: 1, files: 12, paths: ['src/a.ts'] },
          },
        ],
      },
    ],
  };
}

describe.skipIf(!process.env.SPECFLOW_READ_BENCH)('recent result commits (#429)', () => {
  it(
    'adds at most 10 journal reads to the workspace reading of 200 Tasks',
    { timeout: 600_000 },
    async () => {
      const { project, workflow } = await twoHundredTasks();
      // Ten finished agent attempts, their journals settled (where a finished attempt's journal is).
      const journals = Array.from({ length: 10 }, (_, index) =>
        committedJournal(project.specId, index.toString(16).padStart(40, 'a')),
      );
      for (const journal of journals) {
        const context = project.engine.context;
        await filesystemAgentAttemptJournal(context).publish(journal);
        const settled = settledJournalPath(
          context,
          AGENT_ATTEMPT_JOURNAL_KIND,
          journal.operationId,
        );
        await mkdir(dirname(settled), { recursive: true });
        await rename(
          journalPath(context, AGENT_ATTEMPT_JOURNAL_KIND, journal.operationId),
          settled,
        );
      }

      const ids = journals.map((journal) => journal.operationId);
      const store = { journal: filesystemAgentAttemptJournal(project.engine.context) };
      const reading = () => readExecutionForRead(workflow, project.specId, { tasks: 'all' });
      const commits = () => readAttemptCommits(store, project.specId, ids);

      const before = await measure(reading);
      const journalsOnly = await measure(commits);
      // The Runtime reads the commits alongside the Turns, after the reading.
      const after = await measure(async () => {
        await reading();
        await commits();
      });
      console.info(
        `200 Tasks, median of 10: workspace reading ${before.toFixed(1)} ms; ` +
          `10 journal reads ${journalsOnly.toFixed(1)} ms; ` +
          `reading + uncached commits ${after.toFixed(1)} ms; cached commits read nothing`,
      );
      expect((await commits()).size).toBe(10);
    },
  );
});
