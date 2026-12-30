import { randomUUID } from 'node:crypto';
import {
  appendFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  abandonWorkspaceExecutionAdmission,
  admitWorkspaceExecution,
  bootstrapProjectHome,
  closeSpecification,
  discoverSpecifications,
  closeWorktree,
  createSpecificationForTesting,
  cleanUpClosedWorktree,
  prepareDivergentCloseCandidate,
  publishDivergentCloseCandidate,
  inspectCloseOperation,
  prepareCloseGitIntegration,
  publishCloseGitFastForward,
  readWorkspaceSpecification,
  rebindVerifiedClose,
  reserveCloseOperation,
  resumeClose,
  withCheckoutQuiescence,
  type CheckoutQuiescenceVerdict,
  type CloseOperationError,
} from '../../src/testing';
import { sweepIntegrationScratch } from '../../src/specs/lifecycle/git/scratch';
import {
  pendingCloseOperation,
  previewPublicCloseOperation,
  previewPublicWorkspaceCloseOperation,
} from '../../src/specs/operations/api';
import { createGitTestProject, git, commitStaged } from '../support/git-project';

const cleanup: string[] = [];
afterEach(async () => {
  for (const root of cleanup.splice(0).reverse()) {
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  }
});

/** `homeLocalConfig` is written to Project Home before Create, which copies it into the worktree. */
async function fixture(homeLocalConfig?: string) {
  const root = await createGitTestProject(
    'close-worktree-t13-Ż ',
    'runtime: {}\ngit:\n  enabled: true\n',
  );
  cleanup.push(root);
  const branch = git(root, 'symbolic-ref', '--short', 'HEAD');
  await writeFile(
    join(root, '.nevo/config.yaml'),
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: ' + branch + '\n',
  );
  git(root, 'add', '.nevo/config.yaml');
  commitStaged(root, 'pin integration target');
  const engine = await bootstrapProjectHome(root);
  if (homeLocalConfig !== undefined) {
    await writeFile(join(root, '.nevo/local/config.yaml'), homeLocalConfig);
  }

  const spec = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Lifecycle bind and disposal',
    created: '2026-10-18',
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'new-worktree', baseRef: 'HEAD' },
  });
  cleanup.push(dirname(spec.workspaceRoot));
  git(
    spec.workspaceRoot,
    'add',
    '--',
    spec.relativeManifestPath,
    'specs/active/' + spec.slug + '/overview.md',
  );
  commitStaged(spec.workspaceRoot, 'spec source commit');

  return { root, engine, spec };
}

describe('E2.T12–T13 linked Worktree Close lifecycle', () => {
  it('LC26: integrates real Unicode and spaced Git paths with index and file parity', async () => {
    const { root, engine, spec } = await fixture();
    const relative = 'src/Zażółć gęślą 漢字 [spec].txt';
    const content = 'Zażółć gęślą jaźń — 漢字\n';
    await mkdir(join(spec.workspaceRoot, 'src'), { recursive: true });
    await writeFile(join(spec.workspaceRoot, relative), content);
    git(spec.workspaceRoot, 'add', '--', relative);
    commitStaged(spec.workspaceRoot, 'commit real Unicode and bracketed source path');
    const before = git(root, 'rev-parse', 'HEAD');
    const sourceHead = git(spec.workspaceRoot, 'rev-parse', 'HEAD');
    expect(git(spec.workspaceRoot, 'ls-files', '--', ':(literal)' + relative)).not.toBe('');
    const close = await closeWorktree(engine, {
      operationId: randomUUID(),
      specId: spec.specId,
    });
    expect(close.status).toBe('completed');
    expect(git(root, 'rev-parse', 'HEAD')).toBe(sourceHead);
    expect(git(root, 'rev-parse', 'HEAD')).not.toBe(before);
    expect(await readFile(join(root, relative), 'utf8')).toBe(content);
    expect(git(root, 'ls-files', '--', ':(literal)' + relative)).not.toBe('');
    expect(git(root, 'write-tree')).toBe(git(root, 'rev-parse', 'HEAD^{tree}'));
    expect(git(root, 'status', '--porcelain')).toBe('');
    const registry = await engine.readRegistry();
    expect(registry.specBindings.find((x) => x.specId === spec.specId)?.workspaceId).toBe(
      registry.primaryWorkspaceId,
    );
  }, 150000);

  it('refuses to remove the checkout while the host reports an agent there, then resumes', async () => {
    const { root, engine, spec } = await fixture();
    const operationId = randomUUID();
    const busy: CheckoutQuiescenceVerdict = {
      quiet: false,
      sessionIds: ['session-1'],
      message: 'An agent Session works in the worktree.',
    };
    const quiet: CheckoutQuiescenceVerdict = { quiet: true };
    // An agent begins right after the reservation: nothing was changed, so nothing stays reserved.
    const answers: CheckoutQuiescenceVerdict[] = [quiet, busy];
    const host = withCheckoutQuiescence(engine, () => Promise.resolve(answers.shift() ?? busy));
    await expect(closeWorktree(host, { operationId, specId: spec.specId })).rejects.toMatchObject({
      code: 'CLOSE_BLOCKED',
      blockers: [{ kind: 'session-turn-running', subjectIds: ['session-1'] }],
    });
    expect(await inspectCloseOperation(engine, operationId)).toBeUndefined();

    // Quiet before and after the reservation; an agent begins before the removal.
    answers.push(quiet, quiet, busy);
    expect(await closeWorktree(host, { operationId, specId: spec.specId })).toMatchObject({
      status: 'cleanup-pending',
      cleanup: { reason: 'files-in-use', worktree: basename(spec.workspaceRoot) },
    });
    // Integrated and rebound, but the checkout is still there.
    expect((await lstat(spec.workspaceRoot)).isDirectory()).toBe(true);

    const resumed = await closeWorktree(engine, { operationId, specId: spec.specId });
    expect(resumed.status).toBe('completed');
    expect(git(root, 'worktree', 'list', '--porcelain').match(/worktree /gu)).toHaveLength(1);
  }, 150000);

  it('refuses the preview as the Close while an agent works in the checkout it merges into', async () => {
    const { engine, spec } = await fixture();
    const { specId, workspaceId } = spec;
    const turn = { operationId: randomUUID(), ownerId: 'session-1', binding: 'a'.repeat(64) };
    const held = { code: 'CLOSE_CONFLICT', heldBy: { kind: 'external', ownerId: 'session-1' } };
    const operationId = randomUUID();
    const worktree = { kind: 'worktree-close', operationId, specId } as const;
    const specification = { kind: 'specification-close', operationId, specId } as const;
    await admitWorkspaceExecution(engine, turn);

    await expect(previewPublicCloseOperation(engine, worktree)).rejects.toMatchObject(held);
    await expect(previewPublicCloseOperation(engine, specification)).rejects.toMatchObject(held);
    await expect(
      previewPublicWorkspaceCloseOperation(engine, { operationId, workspaceId }),
    ).rejects.toMatchObject(held);
    await expect(closeWorktree(engine, { operationId, specId })).rejects.toMatchObject(held);

    const archiveOnly = { ...specification, integrateToTargetBranch: false };
    await previewPublicCloseOperation(engine, archiveOnly);
    await reserveCloseOperation(engine, archiveOnly);

    await abandonWorkspaceExecutionAdmission(engine, turn);
  }, 150000);

  it('leaves a Close that another call with the same operation ID has moved on', async () => {
    const { engine, spec } = await fixture();
    const operationId = randomUUID();
    let asked = 0;
    // The second question is asked after the reservation: the other call continues it here.
    const host = withCheckoutQuiescence(engine, async () => {
      asked += 1;
      if (asked === 2) {
        await prepareCloseGitIntegration(engine, operationId);

        return { quiet: false, sessionIds: ['session-1'], message: 'An agent works there.' };
      }

      return { quiet: true };
    });
    await expect(closeWorktree(host, { operationId, specId: spec.specId })).rejects.toMatchObject({
      code: 'CLOSE_BLOCKED',
    });
    expect((await inspectCloseOperation(engine, operationId))?.stage).toBe(
      'integration-preparation-initiated',
    );
  }, 150000);

  it('LC02: Worktree Close then primary Spec Close without second merge', async () => {
    const { root, engine, spec } = await fixture();
    const initial = git(root, 'rev-parse', 'HEAD');
    const first = await closeWorktree(engine, {
      operationId: randomUUID(),
      specId: spec.specId,
    });
    expect(first.status).toBe('completed');
    const integratedHead = git(root, 'rev-parse', 'HEAD');
    expect(integratedHead).not.toBe(initial);
    const registryAfterWorktree = await engine.readRegistry();
    const rebound = registryAfterWorktree.specBindings.find((item) => item.specId === spec.specId);
    expect(rebound?.workspaceId).toBe(registryAfterWorktree.primaryWorkspaceId);
    expect(git(root, 'worktree', 'list', '--porcelain').match(/worktree /gu)).toHaveLength(1);
    const second = await closeSpecification(engine, {
      operationId: randomUUID(),
      specId: spec.specId,
    });
    expect(second.status).toBe('completed');
    expect(second.journal.outcome).toBe('archived-in-primary');
    expect(second.journal.integration).toBeUndefined();
    const archivedHead = git(root, 'rev-parse', 'HEAD');
    expect(archivedHead).not.toBe(integratedHead);
    expect(git(root, 'rev-list', '--parents', '-n', '1', archivedHead)).toBe(
      [archivedHead, integratedHead].join(' '),
    );
    expect(git(root, 'worktree', 'list', '--porcelain').match(/worktree /gu)).toHaveLength(1);
    expect((await readWorkspaceSpecification(root, spec.specId)).location).toBe('archive');
    // LC05: the original identity resolves exactly once after both transitions.
    const canonical = await discoverSpecifications(engine);
    expect(canonical).toHaveLength(1);
    expect(canonical[0]).toMatchObject({
      specId: spec.specId,
      status: 'available',
      specification: { location: 'archive' },
    });
    expect(git(root, 'ls-files', '--', 'specs/active/' + spec.slug)).toBe('');
    expect(git(root, 'ls-files', '--', 'specs/archive/' + spec.slug)).toContain(
      'specs/archive/' + spec.slug + '/specification.yaml',
    );
    expect(git(root, 'status', '--porcelain')).toBe('');
    const finalRegistry = await engine.readRegistry();
    expect(finalRegistry.workspaces).toEqual(registryAfterWorktree.workspaces);
    expect(finalRegistry.specBindings).toEqual(registryAfterWorktree.specBindings);
  }, 150000);

  it('integrates, CAS-rebinds, removes only its managed worktree and preserves the Spec and source branch', async () => {
    const { root, engine, spec } = await fixture();
    const initial = await engine.readRegistry();
    const binding = initial.specBindings.find((x) => x.specId === spec.specId);
    expect(binding?.workspaceId).not.toBe(initial.primaryWorkspaceId);
    const sourceBranch = git(spec.workspaceRoot, 'symbolic-ref', '--short', 'HEAD');
    const operationId = randomUUID();
    const outcome = await closeWorktree(engine, { operationId, specId: spec.specId });
    expect(outcome.status).toBe('completed');
    const journal = await inspectCloseOperation(engine, operationId);
    expect(journal?.outcome).toBe('worktree-integrated-and-removed');
    expect(journal?.stage).toBe('completed');
    const current = await engine.readRegistry();
    expect(current.revision).toBe(initial.revision + 2);
    expect(current.specBindings.find((x) => x.specId === spec.specId)?.workspaceId).toBe(
      current.primaryWorkspaceId,
    );
    expect(current.workspaces.some((x) => x.root === spec.workspaceRoot)).toBe(false);
    expect((await readWorkspaceSpecification(root, spec.specId)).location).toBe('active');
    expect(git(root, 'status', '--porcelain')).toBe('');
    expect(git(root, 'show-ref', '--verify', 'refs/heads/' + sourceBranch)).not.toBe('');
    expect(await closeWorktree(engine, { operationId, specId: spec.specId })).toMatchObject({
      status: 'completed',
    });
    await expect(
      closeWorktree(engine, { operationId: randomUUID(), specId: spec.specId }),
    ).rejects.toMatchObject({ code: 'CLOSE_PREFLIGHT' });
  }, 120000);

  it('removes a worktree holding the disposable local cache and an unmodified local configuration copy', async () => {
    const { engine, spec } = await fixture('ai: {}\n');
    expect(await readFile(join(spec.workspaceRoot, '.nevo/local/config.yaml'), 'utf8')).toBe(
      'ai: {}\n',
    );
    const cache = join(spec.workspaceRoot, '.nevo/local/cache/docs-index/units.json');
    await mkdir(dirname(cache), { recursive: true });
    await writeFile(cache, '{}\n');
    const outcome = await closeWorktree(engine, { operationId: randomUUID(), specId: spec.specId });
    expect(outcome.status).toBe('completed');
    await expect(lstat(spec.workspaceRoot)).rejects.toMatchObject({ code: 'ENOENT' });
  }, 300000);

  it('asks about the files of the worktree, copies them and resumes after the project moved on', async () => {
    const { root, engine, spec } = await fixture('ai: {}\n');
    const outside = await mkdtemp(join(tmpdir(), 'close-outside-'));
    cleanup.push(outside);
    await writeFile(join(outside, 'kept.txt'), 'outside\n');
    const write = async (path: string, content: string) => {
      await mkdir(dirname(join(spec.workspaceRoot, path)), { recursive: true });
      await writeFile(join(spec.workspaceRoot, path), content);
    };

    await appendFile(join(spec.workspaceRoot, '.gitignore'), '\nbin/\n*.db\n');
    git(spec.workspaceRoot, 'add', '.gitignore');
    commitStaged(spec.workspaceRoot, 'ignore build output');
    await write('bin/app.dll', 'binary\n');
    await write('data/app.db', 'rows\n');
    await write('report.md', 'report\n');
    await write('.nevo/local/config.yaml', 'ai: { edited: true }\n');
    await write('.nevo/local/scratch/note.md', 'agent note\n');
    await write('.nevo/local/scratch/app/bin/app.dll', 'binary\n');
    await symlink(
      outside,
      join(spec.workspaceRoot, '.nevo/local/scratch/node_modules'),
      'junction',
    );
    await symlink(outside, join(spec.workspaceRoot, 'linked'), 'junction');

    const operationId = randomUUID();
    const request = { operationId, specId: spec.specId };
    const refusal = await closeWorktree(engine, request).catch((error: unknown) => error);
    expect(refusal).toMatchObject({
      code: 'CLOSE_FILES_NEED_DECISION',
      worktree: {
        remove: {
          entries: expect.arrayContaining([
            { path: '.nevo/local/scratch/app/bin/' },
            { path: 'bin/' },
          ]) as object[],
        },
        copy: { entries: [{ path: '.nevo/local/scratch', files: 2 }] },
        ask: {
          entries: [
            { path: '.nevo/local/config.yaml', kind: 'local-config' },
            { path: 'data/app.db', kind: 'ignored' },
            { path: 'linked', kind: 'link' },
            { path: 'report.md', kind: 'untracked' },
          ],
        },
      },
    });
    expect(await inspectCloseOperation(engine, operationId)).toBeUndefined();

    const { seen } = (refusal as CloseOperationError).worktree!.ask;
    const files = { worktree: 'remove', delete: ['data/app.db'], seen } as const;
    // An agent begins right before the removal, after the merge.
    let asked = 0;
    const host = withCheckoutQuiescence(engine, () =>
      Promise.resolve(
        (asked += 1) < 3
          ? { quiet: true }
          : { quiet: false, sessionIds: ['session-1'], message: 'An agent works there.' },
      ),
    );
    expect(await closeWorktree(host, { ...request, files })).toMatchObject({
      status: 'cleanup-pending',
      cleanup: { reason: 'files-in-use' },
    });

    // The target branch and the registry change before the owner comes back.
    await writeFile(join(root, 'later.txt'), 'later\n');
    git(root, 'add', 'later.txt');
    commitStaged(root, 'later work on the target');
    const later = await createSpecificationForTesting(engine, {
      operationId: randomUUID(),
      title: 'Later work',
      created: '2026-10-19',
      archetype: { id: 'minimal', version: 1 },
      target: { kind: 'new-worktree', baseRef: 'HEAD' },
    });
    cleanup.push(dirname(later.workspaceRoot));

    expect(await resumeClose(engine, operationId)).toMatchObject({
      status: 'completed',
      journal: { outcome: 'worktree-integrated-and-removed' },
    });
    await expect(lstat(spec.workspaceRoot)).rejects.toMatchObject({ code: 'ENOENT' });
    const worktrees = git(root, 'worktree', 'list', '--porcelain');
    expect(worktrees).not.toContain(basename(spec.workspaceRoot));
    expect(worktrees).toContain(basename(later.workspaceRoot));
    expect((await engine.readRegistry()).workspaces).toHaveLength(2);
    const closed = join(root, '.nevo/local/closed');
    const copies = join(closed, (await readdir(closed))[0]!);
    expect(await readFile(join(copies, 'scratch/note.md'), 'utf8')).toBe('agent note\n');
    // Its build output is gone, and a link with such a name is noted and never followed.
    expect((await readdir(join(copies, 'scratch'))).sort()).toEqual([
      'node_modules.link.txt',
      'note.md',
    ]);
    expect(await readFile(join(copies, 'files/report.md'), 'utf8')).toBe('report\n');
    expect(await readFile(join(copies, 'files/.nevo/local/config.yaml'), 'utf8')).toContain(
      'edited',
    );
    expect(await readdir(join(copies, 'files'))).toEqual(['.nevo', 'linked.link.txt', 'report.md']);
    expect(await readFile(join(outside, 'kept.txt'), 'utf8')).toBe('outside\n');
    expect(git(root, 'status', '--porcelain')).toBe('');
  }, 150000);

  it('never removes a checkout that replaced the closed one, and leaves it when asked to', async () => {
    const { engine, spec } = await fixture();
    const operationId = randomUUID();
    await reserveCloseOperation(engine, {
      kind: 'worktree-close',
      operationId,
      specId: spec.specId,
    });
    await prepareCloseGitIntegration(engine, operationId);
    await publishCloseGitFastForward(engine, operationId);
    await rebindVerifiedClose(engine, operationId);
    const markerPath = join(spec.workspaceRoot, '.nevo/local/state/workspace-identity.json');
    const original = JSON.parse(await readFile(markerPath, 'utf8')) as Record<string, unknown>;
    await writeFile(markerPath, JSON.stringify({ ...original, instanceId: randomUUID() }) + '\n');
    expect(await cleanUpClosedWorktree(engine, operationId)).toMatchObject({
      status: 'cleanup-pending',
      cleanup: { reason: 'worktree-changed' },
    });

    expect(await cleanUpClosedWorktree(engine, operationId, { worktree: 'keep' })).toMatchObject({
      status: 'completed',
      journal: { outcome: 'integrated-worktree-kept' },
    });
    expect((await lstat(markerPath)).isFile()).toBe(true);
    expect((await engine.readRegistry()).workspaces).toHaveLength(1);
  }, 120000);

  it('removes the detached scratch checkout of a divergent Close', async () => {
    const { root, engine, spec } = await fixture();
    await writeFile(join(root, 'only-on-primary.txt'), 'a divergent primary edit\n');
    git(root, 'add', 'only-on-primary.txt');
    commitStaged(root, 'advance target branch');
    const operationId = randomUUID();
    const result = await closeWorktree(engine, { operationId, specId: spec.specId });
    expect(result.status).toBe('completed');
    const journal = await inspectCloseOperation(engine, operationId);
    expect(journal?.integration?.relationship).toBe('divergent');
    expect(journal?.stage).toBe('completed');
    const scratchRoot = journal?.scratch?.root;
    expect(scratchRoot).toBeTruthy();
    await expect(lstat(scratchRoot!)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(git(root, 'worktree', 'list', '--porcelain')).not.toContain(
      scratchRoot!.replaceAll('\\', '/'),
    );
    expect(git(root, 'worktree', 'list', '--porcelain')).not.toContain(
      spec.workspaceRoot.replaceAll('\\', '/'),
    );
    expect(git(root, 'status', '--porcelain')).toBe('');
    expect((await readWorkspaceSpecification(root, spec.specId)).location).toBe('active');
  }, 120000);

  it('leaves a scratch checkout it cannot remove for the next Close', async () => {
    const { root, engine, spec } = await fixture();
    await writeFile(join(root, 'target-advance.txt'), 'diverge\n');
    git(root, 'add', 'target-advance.txt');
    commitStaged(root, 'divergent target');
    const operationId = randomUUID();
    await reserveCloseOperation(engine, {
      kind: 'worktree-close',
      operationId,
      specId: spec.specId,
    });
    await prepareCloseGitIntegration(engine, operationId);
    const candidate = await prepareDivergentCloseCandidate(engine, operationId);
    expect(candidate.stage).toBe('integration-scratch-candidate');
    await publishDivergentCloseCandidate(engine, operationId);
    await rebindVerifiedClose(engine, operationId);

    const { root: scratch } = candidate.scratch!;
    git(root, 'worktree', 'lock', '--reason', 'block scratch cleanup', scratch);
    expect((await cleanUpClosedWorktree(engine, operationId)).status).toBe('completed');
    expect((await lstat(scratch)).isDirectory()).toBe(true);

    git(root, 'worktree', 'unlock', scratch);
    await sweepIntegrationScratch(engine);
    await expect(lstat(scratch)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(git(root, 'worktree', 'list', '--porcelain').match(/worktree /gu)).toHaveLength(1);
  }, 120000);

  it('keeps a durable rebound stage and refuses stale duplicate CAS after interrupted cleanup', async () => {
    const { root, engine, spec } = await fixture();
    const operationId = randomUUID();
    await reserveCloseOperation(engine, {
      kind: 'worktree-close',
      operationId,
      specId: spec.specId,
    });
    await prepareCloseGitIntegration(engine, operationId);
    // What a person reads when the Close stops around its merge.
    const read: unknown[] = [];
    const readPending = async () => {
      const pending = await pendingCloseOperation(engine, spec.specId);
      read.push([pending?.status, pending?.mergeState]);
    };

    await publishCloseGitFastForward(engine, operationId, readPending, readPending);
    await readPending();
    const recorded = await rebindVerifiedClose(engine, operationId);
    expect(recorded.stage).toBe('binding-rebound');
    await readPending();
    expect(read).toEqual([
      ['recovery-required', 'pending'],
      ['recovery-required', 'done'],
      ['in-progress', 'done'],
      ['cleanup-pending', 'done'],
    ]);
    const initialRevision = (await engine.readRegistry()).revision;
    await expect(rebindVerifiedClose(engine, operationId)).resolves.toEqual(recorded);
    expect((await engine.readRegistry()).revision).toBe(initialRevision);
    const completed = await cleanUpClosedWorktree(engine, operationId);
    expect(completed.status).toBe('completed');
    expect((await readWorkspaceSpecification(root, spec.specId)).location).toBe('active');
  }, 120000);
});
