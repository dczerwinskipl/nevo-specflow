import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createGitTestProject, git } from './support/git-project';

import {
  addWorkspace,
  bindSpecToWorkspace,
  bootstrapProjectHome,
  createSpecificationScaffold,
  discoverSpecifications,
  readCanonicalSpecDocument,
  readCanonicalSpecSources,
  openSpecFlowEngine,
  provisionLinkedWorkspaceIdentity,
  resolveSpecification,
  workspaceRegistryPath,
  updateWorkspaceRegistry,
  type SpecFlowEngine,
  type SpecificationScaffold,
  seedCatalogueForTesting,
} from '../src/testing';
import { discoverSpecificationsForCreateAdmission, unusableCauseOf } from '../src/specs/discovery';
import { SpecificationError } from '../src/specs/model';

const catalogue = await seedCatalogueForTesting();

// Real-Git and checkout-incarnation probes are disk-intensive on Windows,
// especially when concurrent crash/multiprocess suites run in CI.
// Preserve all assertions but use a realistic per-test timeout.
vi.setConfig({ testTimeout: 90_000 });

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })),
  );
});

async function project(): Promise<{ root: string; engine: SpecFlowEngine }> {
  const root = await createGitTestProject('specflow-discovery-Ż space ', 'runtime: {}\n');
  roots.push(root);

  return { root, engine: await bootstrapProjectHome(root) };
}

async function linkedWorkspace(engine: SpecFlowEngine, branch = 'spec/discovery') {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-linked-Ż space ')));
  roots.push(root);
  git(engine.context.project.homeRoot, 'worktree', 'add', '-q', '-b', branch, root);
  const registration = await provisionLinkedWorkspaceIdentity(
    engine.context,
    root,
    randomUUID(),
    false,
  );
  await updateWorkspaceRegistry(engine.context, (registry) => addWorkspace(registry, registration));

  return registration;
}

async function persist(root: string, scaffold: SpecificationScaffold): Promise<string> {
  for (const file of scaffold.files) {
    const absolute = join(root, file.relativePath);
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, file.content, 'utf8');
  }

  return join(root, scaffold.files[0]!.relativePath);
}

function scaffold(specId: string, title: string): SpecificationScaffold {
  return createSpecificationScaffold({
    catalogue,
    archetypeId: 'minimal',
    specId,
    title,
    created: '2026-10-14',
  });
}

describe('E2.T03 — canonical Specification binding and discovery (real Git)', () => {
  it('describes the checkout from registration and policy, and from registration alone when the policy cannot be read', async () => {
    const { root, engine } = await project();
    const specId = randomUUID();
    await persist(root, scaffold(specId, 'Checkout facts'));
    const configPath = engine.context.project.projectConfigPath;
    const read = async () =>
      (await readCanonicalSpecSources(engine, (id) => id === specId, { checkout: true }))[0];

    await writeFile(
      configPath,
      'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: develop\n',
    );
    expect(await read()).toMatchObject({
      status: 'available',
      checkout: { kind: 'primary', integrationBranch: { branch: 'develop', source: 'configured' } },
    });

    // Advisory: an unparsable or missing configuration never fails the read.
    await writeFile(configPath, 'git: [\n');
    const unparsable = await read();
    expect(unparsable).toMatchObject({ status: 'available', specId });
    expect(unparsable).toHaveProperty('checkout', { kind: 'primary' });
    await rm(configPath);
    const missing = await read();
    expect(missing).toMatchObject({ status: 'available', specId });
    expect(missing).toHaveProperty('checkout', { kind: 'primary' });

    // Git is off, which is no failure.
    await writeFile(configPath, 'runtime: {}\ngit:\n  enabled: false\n');
    expect(await read()).not.toHaveProperty('checkout');
  });

  it('C07: deduplicates primary and bound linked manifests, selecting linked content', async () => {
    const { root, engine } = await project();
    const linked = await linkedWorkspace(engine);
    const specId = randomUUID();
    const source = scaffold(specId, 'Shared specification');
    await persist(root, source);
    const linkedManifestPath = await persist(linked.root, source);
    const linkedContent = await readFile(linkedManifestPath, 'utf8');
    await writeFile(linkedManifestPath, linkedContent.replace('priority: 10', 'priority: 20'));
    await updateWorkspaceRegistry(engine.context, (registry) =>
      bindSpecToWorkspace(registry, specId, linked.workspaceId),
    );

    const registryBefore = await readFile(workspaceRegistryPath(engine.context), 'utf8');
    const results = await discoverSpecifications(engine);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      status: 'available',
      specId,
      workspaceId: linked.workspaceId,
      workspaceRoot: linked.root,
      binding: 'explicit',
      specification: { specId, priority: 20 },
    });
    expect(await resolveSpecification(engine, specId)).toEqual(results[0]);
    expect(await readFile(workspaceRegistryPath(engine.context), 'utf8')).toBe(registryBefore);
  });

  it('C08/P05: preserves unavailable linked binding and refuses primary fallback', async () => {
    const { root, engine } = await project();
    const linked = await linkedWorkspace(engine);
    const specId = randomUUID();
    await persist(root, scaffold(specId, 'Stale primary duplicate'));
    await persist(linked.root, scaffold(specId, 'Authoritative linked'));
    await updateWorkspaceRegistry(engine.context, (registry) =>
      bindSpecToWorkspace(registry, specId, linked.workspaceId),
    );
    const registryBefore = await readFile(workspaceRegistryPath(engine.context), 'utf8');
    await rm(linked.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });

    const expected = {
      status: 'workspace_unavailable',
      specId,
      workspaceId: linked.workspaceId,
      binding: 'explicit',
    };
    expect(await resolveSpecification(engine, specId)).toMatchObject(expected);
    expect(await discoverSpecifications(engine)).toEqual([expect.objectContaining(expected)]);
    expect(await readFile(workspaceRegistryPath(engine.context), 'utf8')).toBe(registryBefore);
  });

  it('distinguishes missing bound manifest from unavailable linked checkout', async () => {
    const { root, engine } = await project();
    const linked = await linkedWorkspace(engine);
    const specId = randomUUID();
    await persist(root, scaffold(specId, 'Primary copy retained'));
    await updateWorkspaceRegistry(engine.context, (registry) =>
      bindSpecToWorkspace(registry, specId, linked.workspaceId),
    );

    expect(await resolveSpecification(engine, specId)).toMatchObject({
      status: 'manifest_missing',
      specId,
      workspaceId: linked.workspaceId,
      workspaceRoot: linked.root,
      binding: 'explicit',
    });
    expect(await discoverSpecifications(engine)).toHaveLength(1);
  });

  it('does not scan registered but unbound linked worktrees as canonical specs', async () => {
    const { root, engine } = await project();
    const linked = await linkedWorkspace(engine);
    const primaryId = randomUUID();
    const unboundId = randomUUID();
    await persist(root, scaffold(primaryId, 'Primary spec'));
    await persist(linked.root, scaffold(primaryId, 'Untrusted alternate'));
    await persist(linked.root, scaffold(unboundId, 'Unbound linked-only'));

    expect(await discoverSpecifications(engine)).toMatchObject([
      {
        status: 'available',
        specId: primaryId,
        workspaceId: engine.workspace.workspaceId,
        binding: 'primary-default',
        specification: { title: 'Primary spec' },
      },
    ]);
    await expect(resolveSpecification(engine, unboundId)).rejects.toMatchObject({
      code: 'SPEC_NOT_FOUND',
    });
  });

  it('rejects and ignores unknown external Git worktrees not present in registry', async () => {
    const { root, engine } = await project();
    const outside = await realpath(await mkdtemp(join(tmpdir(), 'specflow-external-')));
    roots.push(outside);
    git(root, 'worktree', 'add', '-q', '-b', 'spec/external', outside);
    const specId = randomUUID();
    await persist(outside, scaffold(specId, 'External only'));
    expect(await discoverSpecifications(engine)).toEqual([]);
    await expect(resolveSpecification(engine, specId)).rejects.toMatchObject({
      code: 'SPEC_NOT_FOUND',
    });
  });

  it('C09: detects contradictory duplicate bindings without repairing corrupted registry', async () => {
    const { root, engine } = await project();
    const linked = await linkedWorkspace(engine);
    const specId = randomUUID();
    await persist(root, scaffold(specId, 'Original'));
    await updateWorkspaceRegistry(engine.context, (registry) =>
      bindSpecToWorkspace(registry, specId, linked.workspaceId),
    );
    const path = workspaceRegistryPath(engine.context);
    const parsed = JSON.parse(await readFile(path, 'utf8')) as {
      specBindings: { specId: string; workspaceId: string; generation: number }[];
    };
    parsed.specBindings.push({
      specId,
      workspaceId: engine.workspace.workspaceId,
      generation: parsed.specBindings[0]!.generation,
    });
    const corrupted = JSON.stringify(parsed);
    await writeFile(path, corrupted);

    await expect(discoverSpecifications(engine)).rejects.toMatchObject({
      code: 'REGISTRY_CORRUPT',
    });
    expect(await readFile(path, 'utf8')).toBe(corrupted);
  });

  it('rejects two distinct canonical Spec IDs sharing one visible slug', async () => {
    const { root, engine } = await project();
    const linked = await linkedWorkspace(engine);
    const firstId = randomUUID();
    const secondId = randomUUID();
    await persist(root, scaffold(firstId, 'Shared slug'));
    await persist(linked.root, scaffold(secondId, 'Shared slug'));
    await updateWorkspaceRegistry(engine.context, (registry) =>
      bindSpecToWorkspace(registry, secondId, linked.workspaceId),
    );
    await expect(discoverSpecifications(engine)).rejects.toMatchObject({
      code: 'SPEC_CONFLICT',
    });
  });

  it('lists a replaced linked checkout as unusable beside the others, and refuses to act on it', async () => {
    const { root, engine } = await project();
    const other = randomUUID();
    await persist(root, scaffold(other, 'Other source'));
    const linked = await linkedWorkspace(engine);
    const specId = randomUUID();
    await persist(linked.root, scaffold(specId, 'Protected source'));
    await updateWorkspaceRegistry(engine.context, (registry) =>
      bindSpecToWorkspace(registry, specId, linked.workspaceId),
    );
    await writeFile(join(linked.root, '.nevo/local/state/workspace-identity.json'), '{}\n');
    const listed = await discoverSpecifications(engine);
    expect(listed).toHaveLength(2);
    expect(listed.find((item) => item.specId === other)?.status).toBe('available');
    expect(listed.find((item) => item.specId === specId)).toEqual({
      status: 'workspace_unusable',
      specId,
      workspaceId: linked.workspaceId,
      binding: 'explicit',
      cause: 'mismatch',
    });
    await expect(resolveSpecification(engine, specId)).rejects.toMatchObject({
      code: 'REGISTRY_WORKSPACE_MISMATCH',
    });
    await expect(discoverSpecificationsForCreateAdmission(engine, new Map())).rejects.toMatchObject(
      { code: 'REGISTRY_WORKSPACE_MISMATCH' },
    );
  });

  it('lists an invalid manifest of a linked checkout as unusable, and refuses to act on it', async () => {
    const { root, engine } = await project();
    const linked = await linkedWorkspace(engine);
    const other = randomUUID();
    const specId = randomUUID();
    const primary = await persist(root, scaffold(other, 'Other source'));
    const manifest = await persist(linked.root, scaffold(specId, 'Merged source'));
    await updateWorkspaceRegistry(engine.context, (registry) =>
      bindSpecToWorkspace(registry, specId, linked.workspaceId),
    );
    const conflict = '<<<<<<< HEAD\npriority: 10\n=======\npriority: 20\n>>>>>>> main';
    const inConflict = async (path: string) =>
      writeFile(path, (await readFile(path, 'utf8')).replace('priority: 10', conflict));
    await inConflict(manifest);

    const listed = await discoverSpecifications(engine);
    expect(listed).toHaveLength(2);
    expect(listed.find((item) => item.specId === other)?.status).toBe('available');
    expect(listed.find((item) => item.specId === specId)).toMatchObject({
      status: 'workspace_unusable',
      cause: 'invalid',
    });
    const invalid = { code: 'SPEC_SOURCE_INVALID' };
    await expect(resolveSpecification(engine, specId)).rejects.toMatchObject(invalid);
    await expect(discoverSpecificationsForCreateAdmission(engine, new Map())).rejects.toMatchObject(
      invalid,
    );

    // Its folder without the file, and an empty folder left behind beside a good one.
    const unusable = async () =>
      (await discoverSpecifications(engine)).find((item) => item.specId === specId);
    const content = await readFile(manifest, 'utf8');
    await rm(manifest);
    expect(await unusable()).toMatchObject({ cause: 'invalid' });
    await writeFile(manifest, content.replace(conflict, 'priority: 10'));
    expect(await unusable()).toMatchObject({ status: 'available' });
    await mkdir(join(linked.root, 'specs/active/left-behind'));
    expect(await unusable()).toMatchObject({ cause: 'invalid' });

    // In the primary checkout nothing tells which Specification it is: a failure of the project.
    await inConflict(primary);
    await expect(discoverSpecifications(engine)).rejects.toMatchObject(invalid);
  });

  it.each([
    ['EMFILE', undefined],
    ['ENOMEM', undefined],
    ['EBUSY', 'unreadable'],
    ['ENOENT', 'invalid'],
    ['ERR_ENCODING_INVALID_ENCODED_DATA', 'invalid'],
    [undefined, 'invalid'],
  ])('takes a manifest that could not be read with %s for %s', (code, expected) => {
    const cause = Object.assign(new Error('No read.'), { code });
    const error = new SpecificationError('SPEC_SOURCE_INVALID', 'No manifest.', { cause });
    expect(unusableCauseOf(error)).toBe(expected);
  });

  it('refreshes manifest edits between reads, without relying on an index or cache', async () => {
    const { root, engine } = await project();
    const specId = randomUUID();
    const path = await persist(root, scaffold(specId, 'Fresh title'));
    expect((await resolveSpecification(engine, specId)).status).toBe('available');
    await writeFile(path, (await readFile(path, 'utf8')).replace('priority: 10', 'priority: 20'));
    expect(await resolveSpecification(engine, specId)).toMatchObject({
      status: 'available',
      specification: { priority: 20 },
    });
  });

  it('works from linked Engine caller while retaining Project Home selection', async () => {
    const { root, engine } = await project();
    const linked = await linkedWorkspace(engine);
    const specId = randomUUID();
    await persist(root, scaffold(specId, 'Canonical primary'));
    const fromLinked = await openSpecFlowEngine({ cwd: linked.root });
    expect(await resolveSpecification(fromLinked, specId)).toMatchObject({
      status: 'available',
      workspaceRoot: root,
      workspaceId: engine.workspace.workspaceId,
    });
  });
});

describe('E2.T08 — untrusted canonical document selectors', () => {
  it('H08: rejects invalid spec identity and document kind without reading arbitrary paths', async () => {
    const { root, engine } = await project();
    const specId = randomUUID();
    await persist(root, scaffold(specId, 'Safe canonical selector'));
    const registryBefore = await readFile(workspaceRegistryPath(engine.context), 'utf8');
    await expect(
      readCanonicalSpecDocument(engine, '../../.nevo/config.yaml', 'manifest'),
    ).rejects.toMatchObject({ code: 'SPEC_VALIDATION_ERROR' });
    // Deliberately bypass the TypeScript literal union to verify runtime rejection.
    await expect(
      readCanonicalSpecDocument(engine, specId, '../../.nevo/config.yaml' as 'manifest'),
    ).rejects.toMatchObject({ code: 'SPEC_VALIDATION_ERROR' });
    expect(await readFile(workspaceRegistryPath(engine.context), 'utf8')).toBe(registryBefore);
  });
});

describe('E2.T07 — canonical reads across concurrent source changes (real Git)', () => {
  it('rejects a binding published after discovery rather than returning the previous source', async () => {
    const { root, engine } = await project();
    const linked = await linkedWorkspace(engine);
    const specId = randomUUID();
    const baseline = scaffold(specId, 'Authoritative source');
    await persist(root, baseline);
    const linkedManifest = await persist(linked.root, baseline);
    await writeFile(
      linkedManifest,
      (await readFile(linkedManifest, 'utf8')).replace(
        'title: Authoritative source',
        'title: New linked authority',
      ),
    );

    let registryReads = 0;
    const racingEngine: SpecFlowEngine = {
      ...engine,
      async readRegistry() {
        const snapshot = await engine.readRegistry();
        registryReads++;
        if (registryReads === 3) {
          // Simulate the independent writer winning immediately after
          // discovery's final registry check, before manifest bytes are read.
          await updateWorkspaceRegistry(engine.context, (registry) =>
            bindSpecToWorkspace(registry, specId, linked.workspaceId),
          );
        }

        return snapshot;
      },
    };
    await expect(readCanonicalSpecSources(racingEngine)).rejects.toMatchObject({
      code: 'SPEC_CONFLICT',
    });
    expect(registryReads).toBe(4);
    expect(await readCanonicalSpecSources(engine)).toMatchObject([
      {
        status: 'available',
        workspaceId: linked.workspaceId,
        binding: 'explicit',
        specification: { title: 'New linked authority' },
      },
    ]);
  });

  it('rejects a document read if the canonical binding changes during resolution', async () => {
    const { root, engine } = await project();
    const linked = await linkedWorkspace(engine);
    const specId = randomUUID();
    const source = scaffold(specId, 'Document source');
    await persist(root, source);
    await persist(linked.root, source);

    let registryReads = 0;
    const racingEngine: SpecFlowEngine = {
      ...engine,
      async readRegistry() {
        const snapshot = await engine.readRegistry();
        registryReads++;
        if (registryReads === 3) {
          await updateWorkspaceRegistry(engine.context, (registry) =>
            bindSpecToWorkspace(registry, specId, linked.workspaceId),
          );
        }

        return snapshot;
      },
    };
    await expect(readCanonicalSpecDocument(racingEngine, specId, 'manifest')).rejects.toMatchObject(
      {
        code: 'SPEC_CONFLICT',
      },
    );
    expect(registryReads).toBe(4);
    expect(await readCanonicalSpecDocument(engine, specId, 'manifest')).toMatchObject({
      status: 'available',
      relativePath: source.files[0]!.relativePath,
    });
  });

  it('reads one coherent manifest revision after an atomic replacement between phases', async () => {
    const { root, engine } = await project();
    const specId = randomUUID();
    const originalPath = await persist(root, scaffold(specId, 'Before atomic replacement'));
    const prior = await readFile(originalPath, 'utf8');
    const updated = prior
      .replace('title: Before atomic replacement', 'title: After atomic replacement')
      .replace('priority: 10', 'priority: 20');
    const temporary = originalPath + '.replacement';
    await writeFile(temporary, updated);

    let registryReads = 0;
    const racingEngine: SpecFlowEngine = {
      ...engine,
      async readRegistry() {
        const snapshot = await engine.readRegistry();
        registryReads++;
        if (registryReads === 3) {
          await rename(temporary, originalPath);
        }

        return snapshot;
      },
    };

    const sources = await readCanonicalSpecSources(racingEngine);
    expect(sources).toMatchObject([
      {
        status: 'available',
        specification: { title: 'After atomic replacement', priority: 20 },
        sourceRevision: createHash('sha256').update(updated, 'utf8').digest('hex'),
      },
    ]);
    expect(registryReads).toBe(4);
  });

  it('refuses a substituted manifest identity in a direct document read', async () => {
    const { root, engine } = await project();
    const specId = randomUUID();
    const path = await persist(root, scaffold(specId, 'Identity check'));
    const before = await readFile(path, 'utf8');
    const substituted = before.replace(specId, randomUUID());
    expect(substituted).not.toBe(before);
    const temporary = path + '.replacement';
    await writeFile(temporary, substituted);

    let registryReads = 0;
    const racingEngine: SpecFlowEngine = {
      ...engine,
      async readRegistry() {
        const snapshot = await engine.readRegistry();
        registryReads++;
        if (registryReads === 3) {
          await rename(temporary, path);
        }

        return snapshot;
      },
    };
    await expect(readCanonicalSpecDocument(racingEngine, specId, 'manifest')).rejects.toMatchObject(
      {
        code: 'SPEC_SOURCE_INVALID',
      },
    );
    expect(registryReads).toBe(3);
  });
});
