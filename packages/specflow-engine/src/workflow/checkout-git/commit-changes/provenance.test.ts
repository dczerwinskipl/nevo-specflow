import { describe, expect, it } from 'vitest';

import { isReadRequest } from '../../../project/request-verification-memo';
import type { AgentAttemptJournal } from '../../agent/journal/model';
import { isAttemptCommitOf } from './provenance';
import { assertCommitSha, assertPatchesRequest } from './request';

const SPEC = 'spec-1';
const SHA = 'c'.repeat(40);

const attempt = (attemptId: string) => ({ hostData: { kind: 'agent-attempt', attemptId } });
const run = (...attemptIds: string[]) => ({ run: { attempts: attemptIds.map(attempt) } });

/** A journal whose attempt commit is done with `sha`, made by the Engine or the owner. */
const journal = (operationId: string, sha: string, by?: 'owner', specId = SPEC) =>
  ({
    operationId,
    subject: { kind: 'specification', specId },
    postActions: [
      {
        kind: 'attempt-commit',
        state: 'done',
        outcomes: [{ commit: { sha }, ...(by ? { by } : {}) }],
      },
    ],
  }) as unknown as AgentAttemptJournal;

const dependencies = (journals: readonly AgentAttemptJournal[]) =>
  ({
    workflow: {
      store: {
        read: () =>
          Promise.resolve({
            specification: { value: run('spec-attempt') },
            runs: [{ value: { ...run('task-attempt', 'owner-attempt'), taskId: 'T1' } }],
          }),
      },
    },
    journal: {
      read: (id: string) => Promise.resolve(journals.find((entry) => entry.operationId === id)),
    },
  }) as unknown as Parameters<typeof isAttemptCommitOf>[0];

describe('isAttemptCommitOf', () => {
  it('admits the commit of a Specification or Task attempt, the owner-made one included', async () => {
    const journals = [
      journal('spec-attempt', 'a'.repeat(40)),
      journal('task-attempt', 'b'.repeat(40)),
      journal('owner-attempt', SHA, 'owner'),
    ];

    await expect(isAttemptCommitOf(dependencies(journals), SPEC, 'a'.repeat(40))).resolves.toBe(
      true,
    );
    await expect(isAttemptCommitOf(dependencies(journals), SPEC, 'b'.repeat(40))).resolves.toBe(
      true,
    );
    await expect(isAttemptCommitOf(dependencies(journals), SPEC, SHA)).resolves.toBe(true);
  });

  it("refuses any other commit and another Specification's journal", async () => {
    const journals = [
      journal('spec-attempt', 'a'.repeat(40)),
      journal('task-attempt', SHA, undefined, 'other'),
    ];

    await expect(isAttemptCommitOf(dependencies(journals), SPEC, 'd'.repeat(40))).resolves.toBe(
      false,
    );
    await expect(isAttemptCommitOf(dependencies(journals), SPEC, SHA)).resolves.toBe(false);
  });

  it('reads the snapshot as a read request, so its Specification lookup starts no Git process', async () => {
    let inReadRequest: boolean | undefined;
    const read = {
      workflow: {
        store: {
          read: () => {
            inReadRequest = isReadRequest();

            return Promise.resolve({ specification: undefined, runs: [] });
          },
        },
      },
      journal: { read: () => Promise.resolve(undefined) },
    } as unknown as Parameters<typeof isAttemptCommitOf>[0];

    await expect(isAttemptCommitOf(read, SPEC, SHA)).resolves.toBe(false);
    expect(inReadRequest).toBe(true);
  });
});

describe('request boundary', () => {
  it('names a commit only by its full id', () => {
    expect(() => assertCommitSha(SHA)).not.toThrow();
    expect(() => assertCommitSha('e'.repeat(64))).not.toThrow();
    for (const sha of ['HEAD', 'c'.repeat(7), 'C'.repeat(40), `${SHA}^`]) {
      expect(() => assertCommitSha(sha)).toThrow(
        expect.objectContaining({ code: 'DOCUMENT_OPERATION_INVALID' }),
      );
    }
  });

  it('takes 1 to 15 unique files, full only with one, and a read key', () => {
    const readKey = 'c'.repeat(32);
    const files = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ path: `f${index}` }));
    expect(() => assertPatchesRequest({ readKey, files: files(15) })).not.toThrow();
    expect(() => assertPatchesRequest({ readKey, files: files(1), full: true })).not.toThrow();
    for (const request of [
      { readKey, files: [] },
      { readKey, files: files(16) },
      { readKey, files: [{ path: 'a' }, { path: 'a', previousPath: 'b' }] },
      { readKey, files: [{ path: '' }] },
      { readKey, files: files(2), full: true as const },
      { readKey: 'not-a-key', files: files(1) },
    ]) {
      expect(() => assertPatchesRequest(request)).toThrow(
        expect.objectContaining({ code: 'DOCUMENT_OPERATION_INVALID' }),
      );
    }
  });
});
