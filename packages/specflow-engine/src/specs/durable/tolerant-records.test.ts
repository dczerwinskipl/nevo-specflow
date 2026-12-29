// A record can be settled (moved to `settled/`) or replaced by another process between the stat and the
// read of a tolerant read: `beforeRead` does that at exactly this point.
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { SpecFlowEngine } from '../../application';
import type { ResolvedProjectHome } from '../../project/home/home';
import { DOCUMENT_CHANGE_JOURNAL_KIND as KIND } from '../documents/changes/journal/kind';
import { buildJournal, TEST_PROJECT_ID } from '../documents/changes/test-support';
import { readDocumentOperationStatus } from '../documents/reads';
import {
  journalPath,
  listRecordsTolerant,
  moveJournalToSettled,
  publishJournal,
  readRecordTolerant,
} from './index';

let beforeRead: ((path: string) => Promise<void>) | undefined;
vi.mock('../../project/fs/windows-safe-fs', async (original) => {
  const actual = await original<typeof import('../../project/fs/windows-safe-fs')>();

  return {
    ...actual,
    readFileWindowsSafe: async (path: string) => {
      const interrupt = beforeRead;
      beforeRead = undefined;
      await interrupt?.(path);

      return actual.readFileWindowsSafe(path);
    },
  };
});

let context: ResolvedProjectHome;
beforeEach(async () => {
  const stateRoot = await realpath(await mkdtemp(join(tmpdir(), 'specflow-tolerant-')));
  context = {
    project: { projectId: TEST_PROJECT_ID, stateRoot },
  } as unknown as ResolvedProjectHome;
  await mkdir(join(stateRoot, KIND.relativeDir), { recursive: true });
});
afterEach(async () => {
  beforeRead = undefined;
  await rm(context.project.stateRoot, { recursive: true, force: true, maxRetries: 5 });
});

async function published() {
  const journal = buildJournal('completed', { operationId: randomUUID() });
  await publishJournal(context, KIND, journal);

  return journal;
}

const settling = (id: string) => () => moveJournalToSettled(context, KIND, id);

it('finds no active record when it is settled before its file is read', async () => {
  const { operationId } = await published();
  beforeRead = settling(operationId);

  expect(await readRecordTolerant(context, KIND, operationId)).toBeUndefined();
});

it('answers the status of an operation that is settled during the read', async () => {
  const { operationId } = await published();
  beforeRead = settling(operationId);

  expect(
    await readDocumentOperationStatus({ context } as unknown as SpecFlowEngine, operationId),
  ).toMatchObject({ operationId, stage: 'completed', commit: { state: 'committed' } });
});

it('leaves a record that is settled during the listing out of it', async () => {
  const journals = [await published(), await published()].sort((left, right) =>
    left.operationId.localeCompare(right.operationId),
  );
  beforeRead = settling(journals[0]!.operationId);

  expect(await listRecordsTolerant(context, KIND)).toMatchObject({
    records: [{ operationId: journals[1]!.operationId }],
    unreadable: [],
  });
});

it('reports a file that could not be read, and reads it again the next time', async () => {
  const { operationId } = await published();
  beforeRead = () => Promise.reject(Object.assign(new Error('locked'), { code: 'EACCES' }));

  expect(await listRecordsTolerant(context, KIND)).toMatchObject({
    records: [],
    unreadable: [{ operationId }],
  });
  expect(await listRecordsTolerant(context, KIND)).toMatchObject({
    records: [{ operationId }],
    unreadable: [],
  });
});

it('keeps a corrupt record unreadable', async () => {
  const { operationId } = await published();
  await writeFile(journalPath(context, KIND, operationId), '{"version":1}');

  for (let read = 0; read < 2; read += 1) {
    expect(await listRecordsTolerant(context, KIND)).toMatchObject({
      records: [],
      unreadable: [{ operationId }],
    });
  }
});
