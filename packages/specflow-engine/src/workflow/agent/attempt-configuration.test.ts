// What an agent attempt worked with (ADR 0041): recorded by its start, kept when the archetype or the
// profile changes afterwards.
import { beforeAll, describe, expect, it } from 'vitest';

import { sha256Hex } from '../../hash';
import type { ExecutionCatalogue } from '../definitions/catalogue';
import type { AgentArchetype } from '../definitions/model';
import {
  SPEC,
  positionOf,
  seedExecutionCatalogue,
  specification,
  work,
} from '../operations/operations.test-support';
import { agentAttemptBindingOf, type AgentActor } from '../state/model';
import { readWorkflowHistory } from './history/workflow';
import { memoryAgentDependencies } from './memory.test-support';
import { finalizeAgentAttempt } from './finalize/finalize';
import { proposeAgentFinish } from './proposal/propose';
import { startAgentAttempt } from './start';

const WORKSPACE = '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01';
const ATTEMPTS = [
  '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02',
  '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d03',
] as const;
const INVOCATIONS = [
  '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03',
  '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae04',
] as const;
const PROFILE = '.agents/skills/spec-writer/SKILL.md';
const applied = {
  permissions: { source: 'archetype', allow: ['Bash(pnpm test:*)'] },
  workMode: { mode: 'workspace-write', providerModeId: 'auto', title: 'Auto' },
} as const;

let seeded: ExecutionCatalogue;

beforeAll(async () => {
  seeded = await seedExecutionCatalogue();
});

/** Agent operations whose spec-writer archetype and profile file a test changes at any time. */
function setup() {
  const now = {
    archetype: {
      profile: PROFILE,
      instructions: 'Ask before you assume.',
      sessionPolicy: 'own',
    } as Partial<AgentArchetype>,
    /** The profile file in the checkout. */
    text: '# Writer\r\nFirst version.\r\n',
    /** The file at the time its text is read, when it differs from the one briefed. */
    textAtRead: undefined as string | undefined,
  };
  const fixture = memoryAgentDependencies(
    {
      ...seeded,
      archetype: (id) => {
        const found = seeded.archetype(id);

        return found && id === 'spec-writer' ? { ...found, ...now.archetype } : found;
      },
    },
    ATTEMPTS[0],
  );
  const { dependencies, claims, state } = fixture;
  dependencies.context.singleFile = (_specId, path) =>
    Promise.resolve({ path, bytes: now.text.length, sha256: sha256Hex(now.text) });
  dependencies.context.singleFileText = (_specId, _path, sha256) => {
    const text = now.textAtRead ?? now.text;

    return Promise.resolve(sha256Hex(text) === sha256 ? text : undefined);
  };

  const start = async (step: string, index: 0 | 1, attempt?: number) => {
    const invocationId = INVOCATIONS[index];
    Object.assign(dependencies, { newId: () => ATTEMPTS[index] });
    claims.set(invocationId, { phase: 'dispatched' });
    state.claimDispatched = true;
    const actor: AgentActor = {
      class: 'agent',
      details: {
        archetype: 'spec-writer',
        provider: 'claude',
        sessionId: attempt === undefined ? `session-${String(index)}` : 'session-0',
      },
    };
    const result = await startAgentAttempt(dependencies, {
      subject: specification,
      archetype: 'feature',
      actor,
      expected: { step, ...(attempt !== undefined ? { attempt } : {}) },
      workspaceId: WORKSPACE,
      turn: { invocationId, turnId: `turn-${String(index)}` },
      ...(attempt === undefined
        ? { launch: { session: { kind: 'fresh' }, effort: 'high', configuration: applied } }
        : {}),
    });

    return { result, actor, invocationId };
  };

  /** Starts an attempt of `step` and finishes it. */
  const complete = async (step: string, index: 0 | 1) => {
    const { actor, invocationId } = await start(step, index);
    await proposeAgentFinish(dependencies, {
      turn: {
        attemptId: ATTEMPTS[index],
        invocationId,
        actor,
        subject: specification,
        step,
        attempt: 1,
      },
      input: {},
    });
    state.claimDispatched = false;
    await finalizeAgentAttempt(dependencies, {
      attemptId: ATTEMPTS[index],
      intent: {
        operationId: invocationId,
        ownerId: actor.details.sessionId ?? '',
        binding: 'c'.repeat(64),
      },
      receipt: { invocationId, process: 'stopped', outcome: 'completed' },
    });
  };

  const history = async (configuration = true) =>
    (
      await readWorkflowHistory(
        fixture.workflow,
        specification,
        undefined,
        configuration ? { configuration } : {},
      )
    ).items;

  return { ...fixture, now, start, complete, history };
}

const lf = (text: string) => text.replaceAll('\r\n', '\n');

describe('the configuration an agent attempt records', () => {
  it('keeps what each attempt worked with after the archetype and the profile changed', async () => {
    const { now, complete, history, workflow } = setup();
    const first = { ...now, archetype: { ...now.archetype } };
    await complete('requirements', 0);

    now.archetype = { profile: PROFILE, instructions: 'Decide yourself.', sessionPolicy: 'fresh' };
    now.text = '# Writer\nSecond version.\n';
    await complete('specification', 1);
    now.archetype = { instructions: 'A third text.' };
    now.text = 'Gone.';

    const configurations = (await history()).map((item) =>
      item.kind === 'attempt' ? item.configuration : undefined,
    );
    expect(configurations).toEqual([
      {
        archetype: { id: 'spec-writer', title: 'Spec writer' },
        instructions: 'Decide yourself.',
        sessionPolicy: 'fresh',
        profile: {
          path: PROFILE,
          sha256: sha256Hex(lf('# Writer\nSecond version.\n')),
          text: '# Writer\nSecond version.\n',
        },
        effort: 'high',
        ...applied,
      },
      {
        archetype: { id: 'spec-writer', title: 'Spec writer' },
        instructions: 'Ask before you assume.',
        sessionPolicy: 'own',
        profile: { path: PROFILE, sha256: sha256Hex(lf(first.text)), text: lf(first.text) },
        effort: 'high',
        ...applied,
      },
    ]);
    // The state names the profile; the text is a file of its own.
    const run = (await workflow.store.read(SPEC)).specification?.value.run;
    expect(JSON.stringify(run)).not.toContain('First version.');
  });

  it('is part of the history only on request, and absent for an attempt that has none', async () => {
    const { complete, history, workflow } = setup();
    await complete('requirements', 0);
    await work(workflow, specification);

    expect((await history(false)).every((item) => !('configuration' in item))).toBe(true);
    const [person, agent] = await history();
    expect(person).not.toHaveProperty('configuration');
    expect(agent).toHaveProperty('configuration.instructions', 'Ask before you assume.');
  });

  it('stays as recorded when the attempt is continued with other settings', async () => {
    const { now, start, workflow } = setup();
    await start('requirements', 0);
    const recorded = async () =>
      agentAttemptBindingOf(
        (await workflow.store.read(SPEC)).specification!.value.run.attempts.at(-1),
      )?.configuration;
    const before = await recorded();
    expect(before?.instructions).toBe('Ask before you assume.');

    now.archetype = { ...now.archetype, instructions: 'Decide yourself.' };
    now.text = 'Another profile.';
    expect((await start('requirements', 1, 1)).result.kind).toBe('resumed');

    expect(await recorded()).toEqual(before);
  });

  it('refuses a start whose profile changed after the agent was told about it', async () => {
    const { now, start, workflow } = setup();
    now.textAtRead = 'Edited in between.';

    await expect(start('requirements', 0)).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CONFLICT',
      message: expect.stringContaining(`${PROFILE} changed while the step was starting`) as string,
    });
    expect(await positionOf(workflow, specification)).toBeUndefined();
  });
});
