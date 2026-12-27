import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { CreateChangeRequestRequest, NewChangeRequest } from '@nevo/specflow-contracts/specs';
import {
  bootstrapProjectHome,
  createSpecificationFromRequestForTesting,
  installDefinitionsForTesting,
} from '@nevo/specflow-engine/testing';
import { afterEach, expect, it, vi } from 'vitest';

import { gitAppFor } from '../../src/features/git/hosting/app.test-support';
import { list, pull } from '../../src/features/git/hosting/github/answers.test-support';

const TOKEN = 'token-nobody-may-see';

vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  // The remote is a local repository, which has no Git host.
  readProjectHosting: () =>
    Promise.resolve({
      enabled: true,
      settings: { tokenEnv: { 'github.com': 'TEST_TOKEN' } },
      repository: { host: 'github.com', path: 'team/app' },
    }),
}));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const roots: string[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** A project with a new Specification that has one commit of code, and its remote. */
async function setUp() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'nevo-create-request-')));
  roots.push(directory);
  const work = join(directory, 'work');
  const origin = join(directory, 'origin.git');
  git(directory, 'init', '--bare', '-b', 'main', origin);
  git(directory, 'init', '-b', 'main', work);
  git(work, 'config', 'user.name', 'Test');
  git(work, 'config', 'user.email', 'test@example.org');
  git(work, 'config', 'core.hooksPath', join(directory, 'no-hooks'));
  await mkdir(join(work, '.nevo'));
  await writeFile(join(work, '.gitignore'), '.nevo/local/\n');
  await writeFile(
    join(work, '.nevo/config.yaml'),
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: main\n',
  );
  git(work, 'add', '-A');
  git(work, 'commit', '-m', 'initial');
  git(work, 'remote', 'add', 'origin', origin);
  git(work, 'push', 'origin', 'main');
  const engine = await bootstrapProjectHome(work);
  await installDefinitionsForTesting(engine);
  const { specId, workspaceRoot } = await createSpecificationFromRequestForTesting(engine, {
    title: 'Team calendar',
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'new-worktree' },
  });
  await writeFile(join(workspaceRoot, 'app.txt'), 'one\n');
  git(workspaceRoot, 'add', 'app.txt');
  git(workspaceRoot, 'commit', '-m', 'feat: a page');

  return { directory, engine, specId, origin, root: workspaceRoot };
}

/** GitHub with one repository that knows the pushed branches of `origin`. */
function gitHub(origin: string, branch: string) {
  const open: object[] = [];
  const sent: { readonly url: string; readonly body: Record<string, unknown> }[] = [];
  let next: 'answer' | 'refuse' | 'lose' = 'answer';
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    if (url.endsWith('/graphql')) {
      return Promise.resolve(
        Response.json(
          (body.query as string).includes('pullRequestTemplates')
            ? {
                data: {
                  repository: {
                    pullRequestTemplates: [
                      { filename: 'pull_request_template.md', body: '## Summary\n\n## Changes\n' },
                    ],
                  },
                },
              }
            : list(open),
        ),
      );
    }

    sent.push({ url, body });
    const now = next;
    next = 'answer';
    if (now === 'refuse') {
      return Promise.resolve(Response.json({}, { status: 403 }));
    }

    if (open.length > 0) {
      return Promise.resolve(
        Response.json(
          { errors: [{ message: `A pull request already exists for team:${branch}.` }] },
          { status: 422 },
        ),
      );
    }

    if (git(origin, 'branch', '--list', body.head as string) === '') {
      return Promise.resolve(
        Response.json({ errors: [{ field: 'head', code: 'invalid' }] }, { status: 422 }),
      );
    }

    const created = { number: 7, title: body.title };
    open.push(pull([], { ...created, headRefName: branch, isDraft: body.draft }));

    return now === 'lose'
      ? Promise.reject(new TypeError('reset'))
      : Promise.resolve(Response.json(created, { status: 201 }));
  });

  return {
    open,
    sent,
    next: (how: typeof next) => {
      next = how;
    },
  };
}

it('pushes and creates one pull request, whatever fails on the way', async () => {
  const { directory, engine, specId, origin, root } = await setUp();
  const branch = git(root, 'branch', '--show-current');
  vi.stubEnv('TEST_TOKEN', TOKEN);
  const host = gitHub(origin, branch);
  const app = gitAppFor(['spec.push-branch', 'repository.view'], { engine });
  const route = `/api/specs/${specId}/change-requests`;
  const read = async () => {
    const answer = (await app.inject(`${route}/new`)).json<NewChangeRequest>();

    return answer.status === 'available' ? answer.form : undefined;
  };

  const create = async (payload: CreateChangeRequestRequest) => {
    const response = await app.inject({ method: 'POST', url: route, payload });

    return { status: response.statusCode, body: response.json<object>() };
  };

  const onRemote = () =>
    git(origin, 'for-each-ref', '--format=%(objectname)', 'refs/heads/' + branch);

  const { push, ...form } = (await read())!;
  expect({ push, form }).toMatchObject({
    push: { kind: 'new-branch' },
    form: {
      branch,
      head: git(root, 'rev-parse', 'HEAD'),
      base: 'main',
      title: 'Team calendar',
      description: '## Summary\n\nTeam calendar\n\n## Changes',
    },
  });
  const request = { ...form, push: 'new-branch', draft: true } as const;

  // Not what the user saw, or a push that was not allowed: nothing is sent anywhere.
  expect(await create({ ...request, head: 'a'.repeat(40) })).toMatchObject({
    status: 409,
    body: { code: 'CHANGE_REQUEST_STALE' },
  });
  const { push: _push, ...unconfirmed } = request;
  expect(await create(unconfirmed)).toMatchObject({
    status: 409,
    body: { code: 'PUSH_CONFIRMATION_REQUIRED' },
  });
  expect([onRemote(), host.sent]).toEqual(['', []]);

  // The push is done, the pull request refused.
  host.next('refuse');
  expect(await create(request)).toEqual({
    status: 200,
    body: {
      result: 'not-created',
      pushed: true,
      reason: 'host-failure',
      failure: { kind: 'forbidden' },
    },
  });
  expect(onRemote()).toBe(form.head);
  expect(await read()).toEqual(form);

  // The answer is lost, and the pull request is there.
  const changeRequest = {
    number: 7,
    reference: '#7',
    title: 'Team calendar',
    url: 'https://github.com/team/app/pull/7',
  };
  host.next('lose');
  expect(await create(request)).toEqual({
    status: 200,
    body: { result: 'created', pushed: false, changeRequest },
  });
  expect(await create(request)).toEqual({
    status: 200,
    body: { result: 'exists', pushed: false, changeRequest },
  });
  expect(host.open).toHaveLength(1);
  expect(host.sent).toHaveLength(2);
  expect(host.sent[1]).toEqual({
    url: 'https://api.github.com/repos/team/app/pulls',
    body: {
      title: form.title,
      body: form.description,
      head: branch,
      base: 'main',
      draft: true,
    },
  });
  expect(JSON.stringify(host.sent)).not.toContain(JSON.stringify(directory).slice(1, -1));
  expect(await read()).toBeUndefined();
}, 180_000);
