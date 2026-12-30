import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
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
import { details, list, pull } from '../../src/features/git/hosting/github/answers.test-support';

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

/** GitHub with one repository that knows the pushed branches of `origin` and merges into it. */
function gitHub(origin: string, branch: string) {
  const open: Record<string, unknown>[] = [];
  const sent: { readonly url: string; readonly body: Record<string, unknown> }[] = [];
  let next: 'answer' | 'refuse' | 'lose' = 'answer';
  const listed = () => {
    const oid = git(origin, 'for-each-ref', '--format=%(objectname)', `refs/heads/${branch}`);

    return { data: { ...list(open).data, heads: { h0: oid === '' ? null : { target: { oid } } } } };
  };

  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    if (init.method === 'GET') {
      return Promise.resolve(Response.json({ status: 'merged', details: { sha: 'x' } }));
    }

    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    const query = (body.query ?? '') as string;
    if (query.includes('markPullRequestReadyForReview')) {
      open[0]!.isDraft = false;

      return Promise.resolve(
        Response.json({
          data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } },
        }),
      );
    }

    if (query.includes('pullRequest(number')) {
      return Promise.resolve(Response.json(details({ ...open[0], id: 'PR_7' })));
    }

    if (url.endsWith('/graphql')) {
      return Promise.resolve(
        Response.json(
          query.includes('pullRequestTemplates')
            ? {
                data: {
                  repository: {
                    pullRequestTemplates: [
                      { filename: 'pull_request_template.md', body: '## Summary\n\n## Changes\n' },
                    ],
                  },
                },
              }
            : listed(),
        ),
      );
    }

    sent.push({ url, body });
    if (init.method === 'PUT') {
      const clone = join(origin, '..', 'merging');
      git(origin, 'clone', '-q', origin, clone);
      git(clone, 'merge', '-q', '--squash', body.sha as string);
      git(
        clone,
        ...['-c', 'user.name=Host', '-c', 'user.email=host@example.org'],
        ...['commit', '-q', '-m', body.commit_title as string, '-m', body.commit_message as string],
      );
      git(clone, 'push', '-q', 'origin', 'main');
      Object.assign(open[0]!, {
        state: 'MERGED',
        closedAt: '2026-12-27T12:00:00Z',
        mergeCommit: { oid: git(clone, 'rev-parse', 'HEAD') },
      });

      return Promise.resolve(
        Response.json({ status: 'pending', details: { uuid: 'id-1' } }, { status: 202 }),
      );
    }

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
    const headRefOid = git(origin, 'rev-parse', branch);
    open.push(pull([], { ...created, headRefName: branch, headRefOid, isDraft: body.draft }));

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

it('creates one pull request, whatever fails on the way, and merges it', async () => {
  const { directory, engine, specId, origin, root } = await setUp();
  const branch = git(root, 'branch', '--show-current');
  vi.stubEnv('TEST_TOKEN', TOKEN);
  const host = gitHub(origin, branch);
  const app = gitAppFor(
    ['spec.view', 'spec.push-branch', 'spec.merge-change-request', 'repository.view'],
    { engine },
  );
  const route = `/api/specs/${specId}/change-requests`;
  const read = async () => {
    const answer = (await app.inject(`${route}/new`)).json<NewChangeRequest>();

    return answer.status === 'available' ? answer.form : undefined;
  };

  const create = async (input: Omit<CreateChangeRequestRequest, 'operationId'>) => {
    const payload = { operationId: randomUUID(), ...input };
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

  // Somebody pushed to the branch since the last fetch: their commit is not proposed unseen.
  const theirs = join(directory, 'theirs');
  git(directory, 'clone', '-q', '-b', branch, origin, theirs);
  git(
    theirs,
    ...['-c', 'user.name=Other', '-c', 'user.email=other@example.org'],
    ...['commit', '-q', '--allow-empty', '-m', 'fix: theirs'],
  );
  git(theirs, 'push', '-q', 'origin', branch);
  // Reading the form again would not help: the user hears that the remote's branch has new commits.
  expect(await create({ ...form, draft: true })).toMatchObject({
    status: 409,
    body: { code: 'CHANGE_REQUEST_UNAVAILABLE', reason: 'pull-first' },
  });
  expect(host.sent).toHaveLength(1);
  expect(await read()).toBeUndefined();
  git(theirs, 'push', '-q', '--force', 'origin', `${form.head}:refs/heads/${branch}`);
  git(root, 'fetch', '-q', 'origin');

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
  // So does a Runtime that was started again and knows nothing of the first request.
  const restarted = gitAppFor(['spec.push-branch', 'repository.view'], { engine });
  const again = await restarted.inject({
    method: 'POST',
    url: route,
    payload: { operationId: randomUUID(), ...request },
  });
  expect(again.json()).toEqual({ result: 'exists', pushed: false, changeRequest });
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

  // A draft is not merged; after its end the squash has the title the user saw.
  const merge = (method: string, withoutCi?: string) =>
    app
      .inject({
        method: 'POST',
        url: `${route}/7/merge`,
        payload: {
          headCommit: form.head,
          base: 'main',
          via: 'merge',
          method,
          ...(method === 'squash'
            ? { commitTitle: 'Team calendar (#7)', commitBody: 'Why\n\nCloses #12' }
            : {}),
          ...(withoutCi !== undefined ? { withoutCi } : {}),
        },
      })
      .then((response) => response.json<object>());
  expect(await merge('squash')).toMatchObject({
    result: 'not-merged',
    reason: 'blocked',
    changeRequest: { merge: { blockers: [{ kind: 'draft' }] } },
  });
  const ready = await app.inject({ method: 'POST', url: `${route}/7/ready` });
  expect(ready.json()).toEqual({ result: 'ready' });
  expect(await merge('rebase')).toMatchObject({ result: 'not-merged', reason: 'changed' });
  // Its checks have not started, which the user has to accept.
  expect(await merge('squash')).toMatchObject({
    result: 'not-merged',
    reason: 'ci-changed',
    changeRequest: { merge: { state: 'allowed-without-ci', ci: 'unfinished' } },
  });
  expect(host.sent).toHaveLength(2);
  expect(await merge('squash', 'unfinished')).toEqual({ result: 'merged' });
  expect(await merge('squash')).toEqual({ result: 'merged' });
  expect(host.sent).toHaveLength(3);
  expect(git(origin, 'log', '-1', '--format=%B', 'main').trim()).toBe(
    'Team calendar (#7)\n\nWhy\n\nCloses #12',
  );

  // The merge is fetched, and one answer says what is next. The branch stays everywhere.
  expect((await app.inject(route)).json()).toMatchObject({
    changeRequests: [{ number: 7, state: 'merged' }],
    integration: 'main',
    behind: 1,
    create: 'nothing-new',
    can: { push: true, merge: true },
  });
  expect(onRemote()).toBe(form.head);
  expect(git(root, 'branch', '--show-current')).toBe(branch);
  await writeFile(join(root, 'app.txt'), 'two\n');
  git(root, 'commit', '-am', 'feat: more');
  expect((await app.inject(route)).json()).toMatchObject({ create: 'update-first', behind: 1 });
}, 180_000);

it('shows what the host says after a push, not what it said before', async () => {
  const { engine, specId, origin, root } = await setUp();
  const branch = git(root, 'branch', '--show-current');
  const head = () => git(root, 'rev-parse', 'HEAD');
  git(root, 'push', '-q', 'origin', branch);
  vi.stubEnv('TEST_TOKEN', TOKEN);
  const { open } = gitHub(origin, branch);
  const existing = { number: 7, headRefName: branch, headRefOid: head() };
  open.push(pull([], existing));
  const app = gitAppFor(['spec.view', 'spec.push-branch', 'repository.view'], { engine });
  const list = async () =>
    (await app.inject(`/api/specs/${specId}/change-requests`)).json<object>();
  expect(await list()).toMatchObject({ changeRequests: [{ merge: { headCommit: head() } }] });

  await writeFile(join(root, 'app.txt'), 'two\n');
  git(root, 'commit', '-qam', 'feat: more');
  open[0] = pull([], { ...existing, headRefOid: head() });
  const push = await app.inject({
    method: 'POST',
    url: `/api/specs/${specId}/branch/push`,
    payload: { branch, head: head() },
  });

  expect(push.json()).toMatchObject({ pushed: true });
  expect(await list()).toMatchObject({ changeRequests: [{ merge: { headCommit: head() } }] });
}, 60_000);
