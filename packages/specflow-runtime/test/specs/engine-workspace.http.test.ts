import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  addWorkspace,
  bindSpecToWorkspace,
  bootstrapProjectHome,
  createSpecificationFromRequestForTesting as createSpecificationFromRequest,
  provisionLinkedWorkspaceIdentity,
  updateWorkspaceRegistry,
  installDefinitionsForTesting,
} from '@nevo/specflow-engine/testing';
import { Value } from 'typebox/value';
import { afterEach, describe, expect, it } from 'vitest';
import { SpecificationWorkspaceResponseSchema } from '@nevo/specflow-contracts/specs/workspace';
import type { SpecificationWorkspaceResponse } from '@nevo/specflow-contracts/specs/workspace';

import { InMemoryAuthenticationStore } from '../../src/features/auth/authentication/store/in-memory-store';
import { authCookieNames } from '../../src/features/auth/authentication/http/cookies';
import { createRuntimeApp } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';
import { ARCHETYPE_REQUEST } from '../support/archetype';

function trustedLocalConfig() {
  const config = passwordConfig();

  return { ...config, authentication: { ...config.authentication, mode: 'none' as const } };
}

const roots: string[] = [];
// Real Git and an Engine bootstrap: slow on Windows.
const timeoutMs = process.platform === 'win32' ? 120000 : 45000;

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', args, { cwd, windowsHide: true });
}

async function fixture(gitEnabled = false) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-workspace-')));
  roots.push(root);
  git(root, 'init', '-q');
  await mkdir(join(root, '.nevo'));
  await writeFile(join(root, '.gitignore'), '.nevo/local/\n');
  await writeFile(
    join(root, '.nevo/config.yaml'),
    gitEnabled
      ? 'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: develop\n'
      : 'runtime: {}\ngit:\n  enabled: false\n',
  );
  git(root, 'add', '.gitignore', '.nevo/config.yaml');
  git(
    root,
    '-c',
    'user.name=SpecFlow Test',
    '-c',
    'user.email=specflow@example.invalid',
    'commit',
    '-qm',
    'initial',
  );
  if (gitEnabled) {
    git(root, 'branch', '-m', 'develop');
  }

  const engine = await bootstrapProjectHome(root);
  await installDefinitionsForTesting(engine);

  return { root, engine };
}

describe('Engine-backed specification workspace read', () => {
  it('stays unavailable (not an invented workspace) when no Engine or repository was configured', async () => {
    const app = await createRuntimeApp(trustedLocalConfig());
    try {
      const response = await app.inject(`/api/specs/${randomUUID()}/workspace`);
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ error: 'specification_source_unavailable' });
    } finally {
      await app.close();
    }
  });

  it(
    'returns the identity, overview summary, empty Tasks, registered documents and partial activity of an existing specification, 404 for an unknown one',
    async () => {
      const { root, engine } = await fixture();
      const created = await createSpecificationFromRequest(engine, {
        archetype: { id: 'minimal', version: 1 },
        operationId: randomUUID(),
        title: 'Actual canonical Spec',
        target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
      });
      const manifestPath = join(root, created.relativeManifestPath);
      const overviewPath = join(manifestPath, '..', 'overview.md');
      await writeFile(
        overviewPath,
        '# Actual canonical Spec\n\n<!-- note -->\nSign in with the **company** [identity provider](https://idp.example).\n\nSecond paragraph.\n',
      );
      const manifest = await readFile(manifestPath, 'utf8');
      const manifestCreated = /^created: ['"]?(\d{4}-\d{2}-\d{2})/mu.exec(manifest)?.[1];
      // Create gives every Specification a key; the workspace names it (the Overview, the trail).
      const manifestKey = /^key: ['"]?([a-z0-9-]+)/mu.exec(manifest)?.[1];
      expect(manifestKey).toMatch(/^nevo-\d+$/u);
      const app = await createRuntimeApp(trustedLocalConfig(), { specs: { engine } });
      try {
        const response = await app.inject(`/api/specs/${created.specId}/workspace`);
        expect(response.statusCode, response.body).toBe(200);
        expect(response.headers['cache-control']).toBe('no-store');
        const body = response.json<SpecificationWorkspaceResponse>();
        expect(Value.Check(SpecificationWorkspaceResponseSchema, body)).toBe(true);
        expect(body.workspaceId).toBe(engine.workspace.workspaceId);
        // Git is off: no checkout is described, so the Repository is no destination.
        expect(body).not.toHaveProperty('checkout');
        expect(body.specification).toEqual({
          id: created.specId,
          key: manifestKey,
          title: 'Actual canonical Spec',
          // The overview's first paragraph as plain text, from the same canonical read.
          summary: 'Sign in with the company identity provider.',
          preparationState: 'empty',
          attention: [],
        });
        const unavailable = { state: 'unavailable', reason: 'not_implemented' };
        expect(body.sections).toEqual({
          // The Engine's Task resources: none yet, a verified empty section.
          tasks: {
            state: 'available',
            data: {
              groups: [],
              completed: 0,
              total: 0,
              cancelled: 0,
              ended: 0,
              onHold: 0,
              attention: [],
              overview: { rows: [], compact: [] },
              activeWorks: [],
              recentResults: { items: [], hasMore: false },
            },
          },
          documents: body.sections.documents,
          // Managed Sessions are disabled in this Runtime: the registry is unreadable.
          sessions: { state: 'unavailable', reason: 'source_unavailable' },
          // Sessions disabled: only the Specification-created event.
          activity: {
            state: 'available',
            data: {
              items: manifestCreated
                ? [
                    {
                      id: 'specification-created',
                      occurredAt: manifestCreated,
                      kind: 'info',
                      event: 'specification_created',
                      title: 'Specification created',
                      description: '',
                    },
                  ]
                : [],
            },
          },
          repository: unavailable,
        });
        expect(manifestCreated).toMatch(/^\d{4}-\d{2}-\d{2}$/u);

        // An overview-only change updates the summary but not the manifest revision.
        await writeFile(overviewPath, 'Rewritten overview.\n');
        const rewritten = (
          await app.inject(`/api/specs/${created.specId}/workspace`)
        ).json<SpecificationWorkspaceResponse>();
        expect(rewritten.specification.summary).toBe('Rewritten overview.');
        expect(rewritten.revision).toBe(body.revision);

        // A file far larger than the bounded prefix still yields its first paragraph.
        await writeFile(overviewPath, 'Large overview.\n\n' + 'x '.repeat(100_000));
        const large = (
          await app.inject(`/api/specs/${created.specId}/workspace`)
        ).json<SpecificationWorkspaceResponse>();
        expect(large.specification.summary).toBe('Large overview.');

        // A long paragraph is cut to 320 graphemes at a word boundary, ending with an ellipsis.
        await writeFile(overviewPath, 'ząb '.repeat(200) + '\n');
        const long = (
          await app.inject(`/api/specs/${created.specId}/workspace`)
        ).json<SpecificationWorkspaceResponse>();
        expect(long.specification.summary).toBe('ząb '.repeat(78) + 'ząb…');

        // A missing overview is an empty summary, never a failed workspace read.
        await rm(overviewPath);
        const missing = await app.inject(`/api/specs/${created.specId}/workspace`);
        expect(missing.statusCode, missing.body).toBe(200);
        expect(missing.json<SpecificationWorkspaceResponse>().specification.summary).toBe('');
        // Nothing stands in for the missing overview as the expand target.
        const missingDocuments = missing.json<SpecificationWorkspaceResponse>().sections.documents;
        expect(
          missingDocuments.state === 'available' && 'overviewDocumentId' in missingDocuments.data,
        ).toBe(false);
        // The registered documents of the manifest, read through the Engine.
        expect(body.sections.documents.state).toBe('available');
        if (body.sections.documents.state === 'available') {
          const [overview, ...others] = body.sections.documents.data.items;
          expect(others).toEqual([]);
          expect(overview).toMatchObject({
            id: 'overview',
            title: 'Actual canonical Spec',
            filename: 'overview.md',
            kind: 'overview',
          });
          expect(overview?.revision).toMatch(/^[0-9a-f]{64}$/u);
          expect(body.sections.documents.data.overviewDocumentId).toBe('overview');
        }

        expect(body.actions).toEqual({
          startSession: { available: false, reason: 'sessions_disabled' },
        });

        // The revision follows the canonical manifest and the title follows the file.
        await writeFile(
          manifestPath,
          (await readFile(manifestPath, 'utf8')).replace(
            'title: Actual canonical Spec',
            'title: Renamed canonical Spec',
          ),
        );
        const renamed = (
          await app.inject(`/api/specs/${created.specId}/workspace`)
        ).json<SpecificationWorkspaceResponse>();
        expect(renamed.specification.title).toBe('Renamed canonical Spec');
        expect(renamed.revision).not.toBe(body.revision);

        const unknown = await app.inject(`/api/specs/${randomUUID()}/workspace`);
        expect(unknown.statusCode).toBe(404);
        expect(unknown.json()).toEqual({ error: 'specification_not_found' });
        // A slug-shaped identity is not a canonical specification id.
        expect((await app.inject('/api/specs/admission/workspace')).statusCode).toBe(404);
      } finally {
        await app.close();
      }
    },
    timeoutMs,
  );

  it(
    'a specification created over HTTP in a new worktree can be inspected and opened (the Create to workspace path)',
    async () => {
      const { engine } = await fixture(true);
      const app = await createRuntimeApp(trustedLocalConfig(), { specs: { engine } });
      try {
        const operationId = randomUUID();
        const options = await app.inject('/api/specs/create-options');
        expect(options.statusCode, options.body).toBe(200);
        expect(options.json<{ newWorktree: { status: string } }>().newWorktree.status).toBe(
          'available',
        );
        const created = await app.inject({
          method: 'POST',
          url: '/api/specs',
          payload: {
            ...ARCHETYPE_REQUEST,
            title: 'From the new workspace',
            operationId,
            target: { kind: 'new-worktree' },
          },
        });
        expect(created.statusCode, created.body).toBe(201);
        const { specId } = created.json<{ specId: string }>();

        const inspected = await app.inject(`/api/specs/create/operations/${operationId}`);
        expect(inspected.statusCode, inspected.body).toBe(200);
        expect(inspected.json()).toMatchObject({ specId, status: 'completed' });

        // The specification lives in a linked worktree (explicit binding), yet opens like any other.
        const spawns: unknown[] = [];
        const listener = (message: unknown): void => void spawns.push(message);
        subscribe('nevo.specflow.engine.git-process', listener);
        const workspace = await app
          .inject(`/api/specs/${specId}/workspace`)
          .finally(() => unsubscribe('nevo.specflow.engine.git-process', listener));
        expect(workspace.statusCode, workspace.body).toBe(200);
        const body = workspace.json<SpecificationWorkspaceResponse>();
        expect(Value.Check(SpecificationWorkspaceResponseSchema, body)).toBe(true);
        // The checkout as registered and configured, read without Git; the repository section
        // stays unprojected (no field claims the current branch).
        expect(spawns).toEqual([]);
        const registered = (await engine.readRegistry()).workspaces.find(
          (item) => item.workspaceId === body.workspaceId,
        );
        expect(registered?.kind === 'linked' && registered.branch).toEqual(expect.any(String));
        expect(body.checkout).toEqual({
          kind: 'linked',
          createdBranch: registered?.kind === 'linked' ? registered.branch : undefined,
          integrationBranch: { branch: 'develop', source: 'configured' },
        });
        expect(body.sections.repository).toEqual({
          state: 'unavailable',
          reason: 'not_implemented',
        });
        // The binding is the linked worktree's registry id, not the Runtime's primary workspace.
        expect(body.workspaceId).not.toBe(engine.workspace.workspaceId);
        expect(body.workspaceId).toBe(
          (await engine.readRegistry()).specBindings.find((b) => b.specId === specId)?.workspaceId,
        );
        expect(body.specification).toMatchObject({
          id: specId,
          title: 'From the new workspace',
        });
        const overview = await app.inject('/api/specs/overview');
        expect(overview.json<{ items: { id: string }[] }>().items.map((item) => item.id)).toContain(
          specId,
        );
      } finally {
        await app.close();
      }
    },
    timeoutMs * 2,
  );

  it(
    'authorizes by specification before reading: a viewer of another specification gets 403, never its existence',
    async () => {
      const { engine } = await fixture();
      const visible = await createSpecificationFromRequest(engine, {
        archetype: { id: 'minimal', version: 1 },
        operationId: randomUUID(),
        title: 'Granted canonical Spec',
        target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
      });
      const hidden = await createSpecificationFromRequest(engine, {
        archetype: { id: 'minimal', version: 1 },
        operationId: randomUUID(),
        title: 'Hidden canonical Spec',
        target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
      });
      const config = passwordConfig();
      const store = new InMemoryAuthenticationStore();
      const session = store.createSession({
        userId: 'demo-user',
        authenticatedWith: { kind: 'password' },
      });
      const app = await createRuntimeApp(
        {
          ...config,
          authorization: {
            assignments: [
              { userId: 'demo-user', role: 'viewer', scope: { specId: visible.specId } },
            ],
          },
        },
        { auth: { store }, specs: { engine } },
      );
      const headers = { cookie: authCookieNames(config.server.port).session + '=' + session };
      try {
        expect((await app.inject(`/api/specs/${visible.specId}/workspace`)).statusCode).toBe(401);
        expect(
          (await app.inject({ url: `/api/specs/${visible.specId}/workspace`, headers })).statusCode,
        ).toBe(200);
        const denied = await app.inject({ url: `/api/specs/${hidden.specId}/workspace`, headers });
        expect(denied.statusCode).toBe(403);
        expect(denied.json()).toEqual({ error: 'forbidden' });
      } finally {
        await app.close();
      }
    },
    timeoutMs,
  );

  it(
    'answers 503 (a source failure, not 404) for a bound specification whose manifest is missing',
    async () => {
      const { root, engine } = await fixture();
      const linked = await realpath(await mkdtemp(join(tmpdir(), 'specflow-linked-')));
      roots.push(linked);
      git(root, 'worktree', 'add', '-q', '-b', 'test/workspace-missing', linked, 'HEAD');
      const registration = await provisionLinkedWorkspaceIdentity(
        engine.context,
        linked,
        randomUUID(),
        true,
      );
      const boundSpecId = randomUUID();
      await updateWorkspaceRegistry(engine.context, (registry) =>
        bindSpecToWorkspace(
          addWorkspace(registry, registration),
          boundSpecId,
          registration.workspaceId,
        ),
      );
      const app = await createRuntimeApp(trustedLocalConfig(), { specs: { engine } });
      try {
        const response = await app.inject(`/api/specs/${boundSpecId}/workspace`);
        expect(response.statusCode, response.body).toBe(503);
        expect(response.json()).toEqual({
          error: 'specification_source_unavailable',
          code: 'SPEC_MANIFEST_MISSING',
        });
      } finally {
        await app.close();
      }
    },
    timeoutMs,
  );
});
