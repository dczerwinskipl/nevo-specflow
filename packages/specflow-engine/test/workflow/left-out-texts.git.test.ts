// Integration (real project, real Git): a profile and instructions that are not committed stay out of
// everything the run commits (ADR 0041), and nothing waits for them. The Specification has a worktree of
// its own, so its profile and the definitions of the Project Home are in two checkouts. Markers in the
// texts are searched in every file and in every commit.
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { expect, it } from 'vitest';

import {
  createSpecificationForTesting,
  openAgentAttempts,
  readWorkflowHistory,
  resumeAgentTurnContext,
  startAgentAttempt,
  type AgentActor,
} from '../../src/testing';
import {
  agentAttempt,
  autoCommitDocuments,
  cleanup,
  engine,
  root,
  type Spec,
  useAttemptProject,
} from '../support/agent-attempt-project';
import { commitStaged, git } from '../support/git-project';

useAttemptProject('specflow-left-out-');

const ROLE = '.nevo/definitions/agent-archetype/spec-writer.yaml';
const PROFILE = 'private/writer.md';

/** The files below `directory` that say `marker`, `.git` left out. */
async function filesWith(directory: string, marker: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    const relative = path.slice(directory.length + 1).replaceAll('\\', '/');
    if (
      entry.isFile() &&
      !/^\.git(\/|$)/u.test(relative) &&
      (await readFile(path, 'utf8')).includes(marker)
    ) {
      found.push(relative);
    }
  }

  return found;
}

/** The instructions of the role in the Project Home's definition, over the installed ones. */
async function instruct(directory: string, instructions: string) {
  const text = await readFile(join(directory, ROLE), 'utf8');
  const kept = text
    .replace(/^profile:.*\n/mu, '')
    .replace(/^instructions:.*\n(?:(?:[ \t]+.*)?\n)*/mu, '');
  await writeFile(
    join(directory, ROLE),
    `${kept.trimEnd()}\nprofile: ${PROFILE}\ninstructions: ${instructions}\n`,
  );
}

it('starts, retries, continues and finishes an attempt whose texts are not committed, and commits none of them', async () => {
  await autoCommitDocuments(false);
  await writeFile(join(root, '.gitignore'), '.nevo/local/\nprivate/\n');
  await instruct(root, 'Committed role.');
  git(root, 'add', '-A');
  commitStaged(root, 'name a private profile');
  const created = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Private texts',
    created: '2026-12-24',
    archetype: { id: 'feature', version: 1 },
    target: { kind: 'new-worktree', baseRef: 'HEAD' },
  });
  const checkout = created.workspaceRoot;
  cleanup.push(dirname(checkout));
  git(checkout, 'add', '-A');
  commitStaged(checkout, 'Specification source');
  const subject = { kind: 'specification', specId: created.specId } as const;
  const spec: Spec = {
    specId: created.specId,
    archetype: 'feature',
    directory: `specs/active/${created.slug}`,
    subject,
  };
  const profile = async (marker: string) => {
    await mkdir(join(checkout, 'private'), { recursive: true });
    await writeFile(join(checkout, PROFILE), `# Writer\n${marker}\n`);
  };

  // The profile is ignored in the worktree. The role is what the worktree has in HEAD, but not what
  // the agent is given: that is the changed file of the Project Home.
  await profile('PROFILE-ONE');
  await instruct(root, 'ROLE-ONE');
  const sessionId = `session-${randomUUID()}`;
  const actor: AgentActor = {
    class: 'agent',
    details: { archetype: 'spec-writer', provider: 'claude', sessionId },
  };
  const invocationId = randomUUID();
  const { binding } = await startAgentAttempt(await openAgentAttempts(engine), {
    subject,
    archetype: 'feature',
    actor,
    expected: { step: 'requirements' },
    workspaceId: created.workspaceId,
    turn: { invocationId, turnId: 'turn-0' },
  });

  // The start ended before its dispatch; the texts change before it is completed.
  await profile('PROFILE-TWO');
  await instruct(root, 'ROLE-TWO');
  await resumeAgentTurnContext(await openAgentAttempts(engine), {
    subject,
    attemptId: binding.attemptId,
    invocationId,
  });

  // A Continue with a third version, then the finish and its commit.
  await profile('PROFILE-THREE');
  await instruct(root, 'ROLE-THREE');
  const next = await agentAttempt(spec, {
    step: 'requirements',
    archetype: 'spec-writer',
    continues: { sessionId },
    workspaceId: created.workspaceId,
    declared: ['src/app.ts'],
    work: () => writeFile(join(checkout, 'src', 'app.ts'), 'export const app = 1;\n'),
  });
  expect(await next.finalize(next.agent)).toMatchObject({
    kind: 'finished',
    postActions: [{ action: 'attempt-commit', status: 'completed' }],
  });
  expect(git(checkout, 'status', '--porcelain')).toBe('');

  const digest = expect.stringMatching(/^[0-9a-f]{64}$/) as string;
  const leftOut = {
    instructions: { sha256: digest, textLeftOut: true },
    profile: { path: PROFILE, sha256: digest, textLeftOut: true },
  };
  const { workflow } = await openAgentAttempts(engine);
  const { items } = await readWorkflowHistory(workflow, subject, undefined, {
    configuration: true,
  });
  expect(items[0]).toMatchObject({ configuration: { ...leftOut, changes: [leftOut, leftOut] } });
  expect(JSON.stringify(items)).not.toMatch(/PROFILE-|ROLE-/u);

  // The worktree has only the ignored file itself, the Project Home only the changed definition.
  expect(await filesWith(checkout, 'PROFILE-')).toEqual([PROFILE]);
  expect(await filesWith(checkout, 'ROLE-')).toEqual([]);
  expect(await filesWith(root, 'PROFILE-')).toEqual([]);
  expect(await filesWith(root, 'ROLE-')).toEqual([ROLE]);
  expect(git(checkout, 'log', '--all', '--format=%B', '-p')).not.toMatch(/PROFILE-|ROLE-/u);
}, 600_000);

it('holds the instructions of the Project Home once they are committed there', async () => {
  await autoCommitDocuments(false);
  const created = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Two checkouts',
    created: '2026-12-24',
    archetype: { id: 'feature', version: 1 },
    target: { kind: 'new-worktree', baseRef: 'HEAD' },
  });
  const checkout = created.workspaceRoot;
  cleanup.push(dirname(checkout));
  // The worktree's branch has the profile and still the old role.
  await mkdir(join(checkout, 'private'), { recursive: true });
  await writeFile(join(checkout, PROFILE), '# Writer\n');
  git(checkout, 'add', '-A');
  commitStaged(checkout, 'Specification source');
  await instruct(root, 'Committed at home.');
  git(root, 'add', '-A');
  commitStaged(root, 'instruct the role');

  const { binding } = await startAgentAttempt(await openAgentAttempts(engine), {
    subject: { kind: 'specification', specId: created.specId },
    archetype: 'feature',
    actor: {
      class: 'agent',
      details: { archetype: 'spec-writer', provider: 'claude', sessionId: 'session-1' },
    },
    expected: { step: 'requirements' },
    workspaceId: created.workspaceId,
    turn: { invocationId: randomUUID(), turnId: 'turn-0' },
  });

  expect(binding.configuration).toMatchObject({ instructions: { text: 'Committed at home.' } });
  expect(binding.configuration?.profile).not.toHaveProperty('textLeftOut');
}, 600_000);
