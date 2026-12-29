// Integration (Linux only: real SIGKILL, /proc dead proof): the cut points of the document write and
// commit pipeline that the writer and queue suites do not reach with a real kill: inside the Project
// Home control lock (it is never stolen; the operator takeover clears it), during the replace of the
// lease, between the claims of the members of a batch, and while Git holds the index for a commit,
// before and after the branch moved (the parent and the Git process group killed: an orphan
// `index.lock`). After each one the work is
// finished exactly once, no operation is in two commits and the tree is clean.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { afterEach, describe, expect, it } from 'vitest';

import { onLinux } from '../support/platform';

import { inspectProjectControlLock, withProjectControlLock } from '../../src/project/control-lock';
import { applyDocumentChange } from '../../src/specs/documents/api';
import { listDocumentBatches } from '../../src/specs/documents/queue/batch-store';
import { readQueueLease } from '../../src/specs/documents/queue/lease';
import { runQueueOnce } from '../../src/specs/documents/queue/worker';
import { takeOverDocumentQueue } from '../../src/specs/documents/scheduler';
import { findDocumentChangeJournal } from '../../src/specs/documents/write/journal-store';
import { removeTrackedRoots } from '../support/documents-fixture';
import { expectPipelineInvariants, SaveModel } from '../support/document-invariants';
import {
  manualClock,
  commitCount,
  engineCommits,
  isolatedQueue,
  queueProject,
  queueSave,
  type QueueProject,
} from '../support/document-queue';
import { notesPath, notesRevision } from '../support/document-writes';
import {
  awaitProcessMarker,
  readProcessCheckpoint,
  reapVitestWorker,
  spawnVitestWorker,
  terminateCheckpointPid,
  type IndependentVitestWorker,
} from '../support/process-worker';
import { git } from '../support/git-project';

const workers: IndependentVitestWorker[] = [];
const scratch: string[] = [];
afterEach(async () => {
  await Promise.all(scratch.splice(0).map((path) => rm(path, { force: true, recursive: true })));
  await Promise.all(workers.splice(0).map((worker) => reapVitestWorker(worker)));
  await removeTrackedRoots();
});

function spawnQueueWorker(project: QueueProject, cut: string) {
  // Outside the checkout: the working tree is asserted clean.
  const signal = join(tmpdir(), 'cutpoint-worker-' + randomUUID() + '.checkpoint');
  scratch.push(signal);
  const worker = spawnVitestWorker(
    'test/fixtures/queue-worker.test.ts',
    {
      NEVO_QUEUE_WORKER: '1',
      NEVO_QUEUE_WORKER_HOME: project.root,
      NEVO_QUEUE_WORKER_SIGNAL: signal,
      NEVO_QUEUE_WORKER_CUT: cut,
    },
    60000,
  );
  workers.push(worker);

  return { signal, worker };
}

/** Three saves of two documents, queued and acknowledged. */
async function queueThree(project: QueueProject, model: SaveModel): Promise<string[]> {
  const saves: [number, string][] = [
    [1, 'first\n'],
    [2, 'other\n'],
    [1, 'second\n'],
  ];
  const ids: string[] = [];
  for (const [index, content] of saves) {
    const id = await queueSave(project, index, content);
    model.acknowledge(id, notesPath(index), content);
    ids.push(id);
  }

  return ids;
}

/**
 * The control lock is held by the killed `pid`; the next taker releases it on the evidence that the
 * holder is gone (ADR 0027), never by age or timeout.
 */
async function expectLockReleasedOnEvidence(project: QueueProject, pid: number): Promise<void> {
  expect(await inspectProjectControlLock(project.engine.context)).toMatchObject({
    status: 'held',
    pid,
  });
  await withProjectControlLock(project.engine.context, () => Promise.resolve(), {
    waitMs: 150,
    retryMs: 25,
  });
  expect(await inspectProjectControlLock(project.engine.context)).toEqual({ status: 'free' });
}

/** Waits until the process no longer exists, so that nothing it was doing can still be recorded. */
async function processGone(pid: number): Promise<void> {
  for (let tries = 0; tries < 400; tries += 1) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }

    await sleep(10);
  }

  throw new Error('The killed process still exists: ' + pid);
}

/** Exactly one Engine commit names all the operations; no operation is anywhere else. */
async function expectOneCommit(project: QueueProject, ids: readonly string[], before: number) {
  expect(commitCount(project)).toBe(before + 1);
  const [sha] = engineCommits(project);
  expect(engineCommits(project)).toHaveLength(1);
  for (const id of ids) {
    expect(await findDocumentChangeJournal(project.engine.context, id)).toMatchObject({
      stage: 'completed',
      outcome: 'committed',
      sha,
    });
  }
}

describe.skipIf(!onLinux)('a queue worker killed between the claims of a batch', () => {
  for (const claimed of [1, 2, 3]) {
    it(`after member ${claimed} of 3 is claimed: the next process finishes the batch once`, async () => {
      const project = await queueProject();
      const model = new SaveModel();
      const ids = await queueThree(project, model);
      const before = commitCount(project);
      const { signal, worker } = spawnQueueWorker(project, `member-claimed-${claimed}`);
      await awaitProcessMarker(signal, worker, 45000, 30);
      const checkpoint = await readProcessCheckpoint(signal, `member-claimed-${claimed}`);
      await terminateCheckpointPid(checkpoint.pid, worker);

      // The batch record is already written: it refuses overlapping reservations, whatever k is.
      const batches = await listDocumentBatches(project.engine.context);
      expect(batches).toHaveLength(1);
      expect(batches[0]).toMatchObject({ state: 'committing', memberIds: ids });
      await expectPipelineInvariants(project, model, 'stopped');

      const recovered = await runQueueOnce(project.engine, isolatedQueue(), undefined, {
        flush: true,
      });
      expect(recovered).toMatchObject({ status: 'committed', resumed: true });
      await expectOneCommit(project, ids, before);
      await expectPipelineInvariants(project, model, 'drained');
    }, 120000);
  }
});

describe.skipIf(!onLinux)('a queue worker killed inside the control lock', () => {
  for (const cut of ['in-claim-after-lease', 'in-claim-after-record'] as const) {
    it(`at ${cut}: the lock stalls the project until the operator takeover clears it`, async () => {
      const project = await queueProject();
      const model = new SaveModel();
      const ids = await queueThree(project, model);
      const before = commitCount(project);
      const { signal, worker } = spawnQueueWorker(project, cut);
      await awaitProcessMarker(signal, worker, 45000, 30);
      const checkpoint = await readProcessCheckpoint(signal, cut);

      // A live holder is never overridden, not even on the operator's assertion.
      expect(await takeOverDocumentQueue(project.engine, { confirmExecutorStopped: true })).toEqual(
        {
          breaker: 'absent',
          lock: { status: 'refused', reason: 'holder-alive' },
          writes: [],
          manualCommits: [],
          passes: [],
        },
      );
      await terminateCheckpointPid(checkpoint.pid, worker);

      // The holder is dead: its lock is released on that evidence, the queue work stays for the takeover.
      await expectLockReleasedOnEvidence(project, checkpoint.pid);
      expect(
        await takeOverDocumentQueue(project.engine, { confirmExecutorStopped: false }),
      ).toEqual({
        breaker: 'absent',
        lock: { status: 'refused', reason: 'assertion-missing' },
        writes: [],
        manualCommits: [],
        passes: [],
      });
      expect(engineCommits(project)).toEqual([]);

      const taken = await takeOverDocumentQueue(project.engine, {
        confirmExecutorStopped: true,
        queue: isolatedQueue(),
      });
      expect(taken.lock).toEqual({ status: 'free' });
      expect(taken.passes[0]?.results[0]).toMatchObject({ status: 'committed' });
      expect(await inspectProjectControlLock(project.engine.context)).toEqual({ status: 'free' });
      await expectOneCommit(project, ids, before);
      await expectPipelineInvariants(project, model, 'drained');
    }, 120000);
  }

  it('during the replace of the lease: the record names the new executor, the lease the old one, and the takeover finishes it', async () => {
    const project = await queueProject();
    const model = new SaveModel();
    const ids = await queueThree(project, model);
    const before = commitCount(project);

    const first = spawnQueueWorker(project, 'before-commit');
    await awaitProcessMarker(first.signal, first.worker, 45000, 30);
    const executor = await readProcessCheckpoint(first.signal, 'before-commit');
    await terminateCheckpointPid(executor.pid, first.worker);

    // The second process proves the first dead and starts to take the batch over; it stops after the
    // batch record was replaced and before the lease was.
    const second = spawnQueueWorker(project, 'in-resume-after-record');
    await awaitProcessMarker(second.signal, second.worker, 45000, 30);
    const resumer = await readProcessCheckpoint(second.signal, 'in-resume-after-record');
    expect(resumer.pid).not.toBe(executor.pid);
    await terminateCheckpointPid(resumer.pid, second.worker);

    const [batch] = await listDocumentBatches(project.engine.context);
    expect(batch?.executor?.pid).toBe(resumer.pid);
    const lease = await readQueueLease(project.engine.context, project.workspaceId);
    expect(lease?.executor.pid).toBe(executor.pid);
    await expectLockReleasedOnEvidence(project, resumer.pid);
    await expectPipelineInvariants(project, model, 'stopped');

    const taken = await takeOverDocumentQueue(project.engine, {
      confirmExecutorStopped: true,
      queue: isolatedQueue(),
    });
    expect(taken.lock.status).toBe('free');
    expect(taken.passes[0]?.results[0]).toMatchObject({ status: 'committed', resumed: true });
    await expectOneCommit(project, ids, before);
    await expectPipelineInvariants(project, model, 'drained');
  }, 180000);
});

describe.skipIf(!onLinux)('a commit killed while Git holds the index', () => {
  /**
   * A clean filter that hangs while the flag exists and Git holds `index.lock`. It records the process
   * group it runs in, so that the test can kill Git itself, as a machine failure or an OOM kill of the
   * whole group would, and the command of that Git.
   *
   * A commit takes the lock twice: for the update of the index before the branch moves, and for the
   * refresh after it. The refresh always reads the committed files through the filter. The update does
   * it only for a file that is as new as the index or newer (Git cannot tell from the times whether
   * such a file changed), so the time of the files decides which of the two hangs.
   */
  async function hungFilter(project: QueueProject, modified: Date) {
    const gitDir = join(project.root, '.git');
    const flag = join(gitDir, 'hang-flag');
    const groupFile = join(gitDir, 'filter.group');
    const commandFile = join(gitDir, 'filter.command');
    const script = join(gitDir, 'hang-clean.sh');
    await writeFile(
      script,
      [
        `if [ -e "${flag}" ] && [ -e "${gitDir}/index.lock" ]; then`,
        `  group=$(ps -o pgid= -p $$ | tr -d ' ')`,
        `  ps -o args= -p "$group" > "${commandFile}"`,
        `  echo "$group" > "${groupFile}.tmp"; mv "${groupFile}.tmp" "${groupFile}"`,
        '  sleep 600 & wait',
        'fi',
        'cat',
        '',
      ].join('\n'),
    );
    git(project.root, 'config', 'filter.hang.clean', `sh "${script}"`);
    await writeFile(join(project.dir, '.gitattributes'), '*.md filter=hang\n');
    for (const name of await readdir(project.dir)) {
      if (name.endsWith('.md')) {
        await utimes(join(project.dir, name), modified, modified);
      }
    }

    git(project.root, 'add', '--', 'specs');
    git(
      project.root,
      '-c',
      'user.name=T',
      '-c',
      'user.email=t@example.invalid',
      'commit',
      '-qm',
      'filter',
    );

    return { flag, groupFile, commandFile };
  }

  /** Three queued saves whose commit was killed, Runtime and Git, while Git held the index. */
  async function killed(modified: Date) {
    const project = await queueProject();
    const filter = await hungFilter(project, modified);
    const model = new SaveModel();
    const ids = await queueThree(project, model);
    const before = commitCount(project);
    await writeFile(filter.flag, '');

    const { signal, worker } = spawnQueueWorker(project, 'announce-before-commit');
    await awaitProcessMarker(filter.groupFile, worker, 60000, 30);
    const runner = await readProcessCheckpoint(signal, 'announced');
    const group = Number((await readFile(filter.groupFile, 'utf8')).trim());
    expect(Number.isSafeInteger(group) && group > 1).toBe(true);
    // The test process is not in that group (the port runs Git in a group of its own).
    expect(group).not.toBe(
      Number(
        execFileSync('ps', ['-o', 'pgid=', '-p', String(process.pid)], { encoding: 'utf8' }).trim(),
      ),
    );
    // The runner first (it would record the failure of Git), then the group of Git and its filter.
    process.kill(runner.pid, 'SIGKILL');
    await processGone(runner.pid);
    process.kill(-group, 'SIGKILL');
    await worker.done;
    await rm(signal, { force: true });
    // The blocker is the orphan lock from here on; a filter that still hung would stall every Git read.
    await rm(filter.flag);

    const lock = join(project.root, '.git', 'index.lock');
    expect(existsSync(lock)).toBe(true);
    await expectPipelineInvariants(project, model, 'stopped');

    return {
      project,
      model,
      ids,
      before,
      lock,
      command: await readFile(filter.commandFile, 'utf8'),
    };
  }

  it('before the branch moved: the retry waits for the orphan index.lock and commits once it is gone', async () => {
    const { project, model, ids, before, lock, command } = await killed(
      new Date(Date.now() + 24 * 60 * 60_000),
    );
    expect(command).toContain('update-index');
    expect(commitCount(project)).toBe(before);

    // A blocker that passes by itself is waited for: nothing is committed, nothing is lost.
    const blocked = await runQueueOnce(project.engine, isolatedQueue(), undefined, { flush: true });
    expect(blocked.status).not.toBe('committed');
    expect(commitCount(project)).toBe(before);

    await rm(lock);
    // The attempt that met the lock is recorded as a transient blocker with a backoff; once the
    // blocker is gone and the backoff is over, the next pass commits.
    expect(blocked).toMatchObject({
      status: 'failed',
      outcome: 'requeued',
      reason: 'index-locked',
    });
    const later = manualClock();
    later.wallAt(Date.now() + 10 * 60_000);
    await runQueueOnce(project.engine, isolatedQueue({ clock: later }), undefined, { flush: true });
    await expectOneCommit(project, ids, before);
    await expectPipelineInvariants(project, model, 'drained');
  }, 180000);

  it('after the branch moved: the commit stands and is recorded, the orphan index.lock blocks nothing', async () => {
    const { project, model, ids, before, lock, command } = await killed(new Date('2001-01-01'));
    expect(command).toContain('add --refresh');
    expect(commitCount(project)).toBe(before + 1);
    const [sha] = engineCommits(project);
    expect(git(project.root, 'show', `${sha!}:specs/active/hand/${notesPath(1)}`)).toBe('second');
    expect(git(project.root, 'show', `${sha!}:specs/active/hand/${notesPath(2)}`)).toBe('other');

    expect(
      await runQueueOnce(project.engine, isolatedQueue(), undefined, { flush: true }),
    ).toMatchObject({ status: 'committed', sha });
    await expectOneCommit(project, ids, before);
    // The lock is not SpecFlow's to remove; the index was complete before the branch moved.
    expect(existsSync(lock)).toBe(true);
    await rm(lock);
    await expectPipelineInvariants(project, model, 'drained');
  }, 180000);
});

describe.skipIf(!onLinux)('a writer killed inside the control lock', () => {
  it('before its journal is published: nothing is journaled and the same id writes after the takeover', async () => {
    const project = await queueProject();
    const operationId = randomUUID();
    const signal = join(tmpdir(), 'cutpoint-writer-' + randomUUID() + '.checkpoint');
    scratch.push(signal);
    const worker = spawnVitestWorker(
      'test/fixtures/crash-document-worker.test.ts',
      {
        NEVO_DOCUMENT_CRASH_WORKER: '1',
        NEVO_DOCUMENT_CRASH_HOME: project.root,
        NEVO_DOCUMENT_CRASH_SIGNAL: signal,
        NEVO_DOCUMENT_CRASH_CUT: 'before-reservation-publish',
        NEVO_DOCUMENT_CRASH_MODE: 'write',
        NEVO_DOCUMENT_CRASH_LAST_INDEX: '0',
        NEVO_DOCUMENT_CRASH_REQUEST: JSON.stringify({
          action: 'save',
          documentId: 'notes-1',
          content: 'never journaled\n',
          expectedRevision: notesRevision(1),
        }),
        NEVO_DOCUMENT_CRASH_SPEC: project.specId,
        NEVO_DOCUMENT_CRASH_OPERATION: operationId,
      },
      60000,
    );
    workers.push(worker);
    await awaitProcessMarker(signal, worker, 45000, 30);
    const checkpoint = await readProcessCheckpoint(signal, 'before-reservation-publish');
    await terminateCheckpointPid(checkpoint.pid, worker);

    expect(await findDocumentChangeJournal(project.engine.context, operationId)).toBeUndefined();
    expect(await readFile(join(project.dir, notesPath(1)), 'utf8')).toBe('notes 1\n');
    await expectLockReleasedOnEvidence(project, checkpoint.pid);

    const taken = await takeOverDocumentQueue(project.engine, { confirmExecutorStopped: true });
    expect(taken.lock.status).toBe('free');

    const result = await applyDocumentChange(project.engine, project.specId, operationId, {
      action: 'save',
      documentId: 'notes-1',
      content: 'never journaled\n',
      expectedRevision: notesRevision(1),
    });
    expect(result).toMatchObject({ stage: 'queued' });
    expect(await readFile(join(project.dir, notesPath(1)), 'utf8')).toBe('never journaled\n');
  }, 120000);
});
