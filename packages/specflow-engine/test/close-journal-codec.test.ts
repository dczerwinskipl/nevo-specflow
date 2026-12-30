import { randomUUID } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  bootstrapProjectHome,
  createSpecificationForTesting,
  reserveCloseOperation,
  withProjectControlLock,
  type CloseJournal,
  type GitClosePlan,
} from '../src/testing';
import {
  publishCheckpointUnderLock,
  publishCloseCheckpoint,
} from '../src/specs/lifecycle/close/checkpoint';
import { requestJournal } from '../src/specs/lifecycle/closing/request-journal.test-support';
import { isCloseJournal } from '../src/specs/lifecycle/journal/codec';
import { readWorkspaceRegistry } from '../src/project/workspace/registry/registry';
import {
  closeJournalPath,
  publishCloseJournal,
  readCloseJournal,
} from '../src/specs/lifecycle/journal/store';
import { createGitTestProject, git } from './support/git-project';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })),
  );
});

describe('Q01 pure Close journal codec and durable store boundary', () => {
  it('rejects forged checkpoints without persisting them', async () => {
    const root = await createGitTestProject(
      'q01-close-codec-Ż ',
      'runtime: {}\ngit:\n  enabled: true\n',
    );
    roots.push(root);
    const branch = git(root, 'symbolic-ref', '--short', 'HEAD');
    await writeFile(
      join(root, '.nevo/config.yaml'),
      'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: ' + branch + '\n',
    );
    git(root, 'add', '.nevo/config.yaml');
    git(
      root,
      '-c',
      'user.name=SpecFlow Test',
      '-c',
      'user.email=specflow@example.invalid',
      'commit',
      '-qm',
      'pin integration target',
    );
    const engine = await bootstrapProjectHome(root);
    const spec = await createSpecificationForTesting(engine, {
      operationId: randomUUID(),
      title: 'Close codec boundary',
      created: '2026-10-19',
      archetype: { id: 'minimal', version: 1 },
      target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
    });
    git(root, 'add', '--', spec.relativeManifestPath, 'specs/active/' + spec.slug + '/overview.md');
    // Create commits the scaffold itself when Git is enabled; commit by hand only what is still staged.
    if (git(root, 'diff', '--cached', '--name-only') !== '') {
      git(
        root,
        '-c',
        'user.name=SpecFlow Test',
        '-c',
        'user.email=specflow@example.invalid',
        'commit',
        '-qm',
        'commit canonical spec',
      );
    }

    const operationId = randomUUID();
    const reserved = await reserveCloseOperation(engine, {
      kind: 'specification-close',
      operationId,
      specId: spec.specId,
    });
    const journal = reserved.journal;
    const context = engine.context;
    const journalPath = closeJournalPath(context, operationId);
    const originalBytes = await readFile(journalPath, 'utf8');
    const registryRevision = (await engine.readRegistry()).revision;
    const head = git(root, 'rev-parse', 'HEAD');

    expect(isCloseJournal(context, journal, operationId)).toBe(true);
    expect(await readCloseJournal(context, operationId)).toEqual(journal);

    const forged: readonly [string, unknown][] = [
      ['future version', { ...journal, version: 2 }],
      ['changed ownership', { ...journal, gitInstanceId: randomUUID() }],
      ['forged resource', { ...journal, plan: { ...journal.plan, resources: ['spec:other'] } }],
      [
        'forged completed stage',
        { ...journal, stage: 'completed', outcome: 'archived-in-primary' },
      ],
      ['unknown stage', { ...journal, stage: 'not-supported' }],
    ];

    for (const [label, value] of forged) {
      expect(isCloseJournal(context, value, operationId), label).toBe(false);
      await expect(
        withProjectControlLock(context, () => publishCloseJournal(context, value as CloseJournal)),
        label,
      ).rejects.toMatchObject({ code: 'CLOSE_JOURNAL_CORRUPT' });
      expect(await readFile(journalPath, 'utf8')).toBe(originalBytes);
    }

    expect((await engine.readRegistry()).revision).toBe(registryRevision);
    expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(root, 'status', '--porcelain')).toBe('');

    // Structural CAS only: no archive effect or physical Git operation is
    // simulated by this fixture. Full lifecycle tests verify those effects.
    const archived = (name: (index: number) => string, count = 6000) =>
      Array.from({ length: count }, (_, index) => ({
        relativePath: `specs/active/${journal.plan.slug}/${name(index)}`,
        sha256: 'a'.repeat(64),
      }));
    const proposed: CloseJournal = {
      ...journal,
      stage: 'archive-initiated',
      archive: {
        sourceCommit: (journal.plan as GitClosePlan).source.head,
        sourcePath: 'specs/active/' + journal.plan.slug,
        destinationPath: 'specs/archive/' + journal.plan.slug,
        // Agent notes have no total limit: more than the archive's file limit, over 1 MiB of journal.
        files: [
          ...archived((index) => `.execution/notes/${String(index).padStart(36, '0')}.yaml`),
          ...archived(() => 'specification.yaml', 1),
        ],
        archivedManifestSha256: 'b'.repeat(64),
      },
    };
    expect(isCloseJournal(context, proposed, operationId)).toBe(true);
    const documents = [
      ...archived((index) => `a/${String(index).padStart(36, '0')}.md`),
      ...archived(() => 'specification.yaml', 1),
    ];
    expect(
      isCloseJournal(
        context,
        { ...proposed, archive: { ...proposed.archive, files: documents } },
        operationId,
      ),
      'too many documents',
    ).toBe(false);
    const commit = () =>
      publishCloseCheckpoint(engine, journal, proposed, {
        onConflict: 'Stale Close journal.',
        onReadbackFailure: 'Lost durable Close journal.',
        verifyCurrent: async (current) => {
          expect(current).toEqual(journal);
          expect((await readWorkspaceRegistry(context)).revision).toBe(registryRevision);
        },
      });
    const competing = await Promise.allSettled([commit(), commit()]);
    expect(competing.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const stale = competing.find((result) => result.status === 'rejected');
    expect(stale).toMatchObject({
      status: 'rejected',
      reason: { code: 'CLOSE_CONFLICT' },
    });
    expect(await readCloseJournal(context, operationId)).toEqual(proposed);
    expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
    expect((await engine.readRegistry()).revision).toBe(registryRevision);
  }, 120000);

  it('lets a caller that holds the control lock move a journal on', async () => {
    const root = await createGitTestProject('close-checkpoint-under-lock-', 'runtime: {}\n');
    roots.push(root);
    const engine = await bootstrapProjectHome(root);
    const { context } = engine;
    const merged = requestJournal(context.project, 'merge-confirmed');
    const levelling = requestJournal(context.project, 'main-level-initiated');
    const guard = { onConflict: 'Stale.', onReadbackFailure: 'Lost.' };
    await withProjectControlLock(context, async () => {
      await publishCloseJournal(context, merged);
      expect(await publishCheckpointUnderLock(engine, merged, levelling, guard)).toEqual(levelling);
      await expect(
        publishCheckpointUnderLock(engine, merged, levelling, guard),
      ).rejects.toMatchObject({ code: 'CLOSE_CONFLICT', message: 'Stale.' });
    });

    expect(await readCloseJournal(context, merged.plan.operationId)).toEqual(levelling);
  }, 120000);
});
