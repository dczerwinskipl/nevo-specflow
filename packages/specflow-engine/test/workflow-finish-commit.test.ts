// Integration (real project, real Git, auto-commit off): the "Next" commit of the workflow state takes
// only its own operation's paths (#259): a Task index that also carries another operation's
// uncommitted registration is held back, with the Tasks the finish drafted and its run record, so HEAD stays
// consistent. (The B4 hold of a hand-edited path is the same hold, unit-tested with the plan.)
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';

import { afterEach, expect, it } from 'vitest';

import {
  bootstrapProjectHome,
  createSpecificationForTesting,
  createTask,
  finishStep,
  installProjectDefinitions,
  openWorkflow,
  startSpecificationExecution,
} from '../src/testing';
import { manualCommit } from '../src/specs/documents/manual-commit';
import { parseTaskIndex, parseTaskManifest } from '../src/tasks/resource/codec';
import { validateTaskResources } from '../src/tasks/resource/validate';
import { withoutDraftsGate } from './support/definitions';
import { commitStaged, createGitTestProject, git } from './support/git-project';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  }
});

const owner = { class: 'human', details: { actorId: 'local:owner', trust: 'local' } } as const;

/** The Task resource issues of the Specification as HEAD holds it (another clone, a reset). */
function issuesAtHead(root: string, directory: string) {
  const listed = (path: string) =>
    git(root, 'ls-tree', '--name-only', 'HEAD', `${path}/`)
      .split('\n')
      .filter(Boolean)
      .map((entry) => entry.slice(path.length + 1));
  const folders = listed(`${directory}/tasks`).filter((name) => name !== 'index.yaml');
  const index =
    folders.length === 0 && !listed(`${directory}/tasks`).includes('index.yaml')
      ? []
      : parseTaskIndex(git(root, 'show', `HEAD:${directory}/tasks/index.yaml`)).tasks.map(
          (entry) => entry.id,
        );
  const manifests = new Map(
    index
      .filter((taskId) => listed(`${directory}/tasks/${taskId}`).includes('task.yaml'))
      .map((taskId) => [
        taskId,
        parseTaskManifest(git(root, 'show', `HEAD:${directory}/tasks/${taskId}/task.yaml`), taskId),
      ]),
  );
  const runs = listed(`${directory}/.execution/tasks`).map((name) => ({
    taskId: name.replace(/\.yaml$/u, ''),
    state: 'ready' as const,
    attempts: 1,
  }));

  return { index, issues: validateTaskResources({ index, manifests, folders, runs }) };
}

it('holds back an index that carries another uncommitted Task registration, with the Tasks the finish drafted, and keeps HEAD consistent', async () => {
  const root = await createGitTestProject(
    'specflow-finish-commit-',
    'runtime: {}\ngit:\n  enabled: true\n',
  );
  roots.push(root);
  const engine = await bootstrapProjectHome(root);
  await installProjectDefinitions(engine);
  await withoutDraftsGate(root);
  const spec = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Finish commit',
    created: '2026-11-16',
    archetype: { id: 'feature', version: 1 },
    target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
  });
  const directory = 'specs/active/' + spec.slug;
  const subject = { kind: 'specification', specId: spec.specId } as const;
  const dirty = () =>
    // Modified, deleted and untracked files (`status --porcelain` would lose a leading space to trim).
    [
      ...new Set(
        git(root, 'ls-files', '--modified', '--deleted', '--others', '--exclude-standard').split(
          '\n',
        ),
      ),
    ]
      .filter(Boolean)
      .sort();
  git(root, 'add', '--', directory, '.nevo/definitions');
  commitStaged(root, 'commit authored specification');
  const step = async (input: Parameters<typeof finishStep>[1]['input'] = {}) => {
    const started = await startSpecificationExecution(await openWorkflow(engine), {
      specId: spec.specId,
      archetype: 'feature',
      actor: owner,
    });
    if (started.kind === 'terminal') {
      throw new Error('Nothing to start.');
    }

    return finishStep(await openWorkflow(engine), {
      subject,
      step: started.context.step.id,
      attempt: started.context.attempt,
      input,
      actor: owner,
    });
  };

  for (let count = 0; count < 3; count += 1) {
    await step();
  }

  expect(dirty()).toEqual([]);
  // Another operation registers a Task and leaves it uncommitted (auto-commit is off).
  await createTask(await openWorkflow(engine), {
    specId: spec.specId,
    taskId: 'manual',
    title: 'Manual',
    type: 'implementation',
    actor: owner,
  });
  const manual = dirty();

  // The breakdown drafts two Tasks. The index also holds the foreign registration, so it waits, the
  // drafted Tasks wait with it, and so does the run record (it holds the same operation): nothing is
  // committed rather than a run past the breakdown without its Tasks, or the foreign Task.
  const head = git(root, 'rev-parse', 'HEAD');
  const breakdown = await step({
    tasks: [
      { id: 'api', title: 'API', type: 'implementation' },
      { id: 'screen', title: 'Screen', type: 'ui-implementation', dependsOn: ['api'] },
    ],
  });
  const [post] = breakdown.postActions ?? [];
  expect(post).toMatchObject({ action: 'commit-execution-state', status: 'completed' });
  if (post?.status !== 'completed' || !post.held) {
    throw new Error('The commit of the workflow state held nothing.');
  }

  const index = `${directory}/tasks/index.yaml`;
  const run = `${directory}/.execution/specification.yaml`;
  expect(post.held.shared).toEqual([run, index].sort());
  expect(post.held.edited).toEqual([]);
  expect(post.held.paths).toEqual(expect.arrayContaining([index, run]));
  expect(post.held.paths.some((path) => path.startsWith(`${directory}/tasks/api/`))).toBe(true);
  expect(post.commit).toBeUndefined();
  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
  // Exactly what the commit left out stays uncommitted: its held paths and the other operation's.
  expect(dirty()).toEqual([...new Set([...post.held.paths, ...manual])].sort());
  expect(issuesAtHead(root, directory)).toEqual({ index: [], issues: [] });

  // The owner commits the Specification's uncommitted files together: HEAD registers every Task.
  await manualCommit(engine, {
    operationId: randomUUID(),
    scope: 'specification',
    specId: spec.specId,
  });
  expect(dirty()).toEqual([]);
  expect(issuesAtHead(root, directory).issues).toEqual([]);
  expect(issuesAtHead(root, directory).index.sort()).toEqual(['api', 'manual', 'screen']);
}, 600_000);
