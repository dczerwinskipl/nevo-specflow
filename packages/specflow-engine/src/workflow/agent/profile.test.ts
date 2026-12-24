// The agent profile of the step's archetype (ADR 0026 D13): resolved in the attempt's checkout at
// every start and Continue, never inlined, and never silently left out.
import { beforeAll, describe, expect, it } from 'vitest';

import { sha256Hex } from '../../hash';
import type { ExecutionCatalogue } from '../definitions/catalogue';
import type { AgentArchetype } from '../definitions/model';
import {
  SPEC,
  positionOf,
  seedExecutionCatalogue,
  specification,
} from '../operations/operations.test-support';
import type { ContextFileFact } from '../operations/agent-step-context';
import type { AgentActor } from '../state/model';
import { memoryAgentDependencies } from './memory.test-support';
import { agentProfileProblem } from './context/read';
import { resumeAgentTurnContext, startAgentAttempt, type StartAgentAttemptInput } from './start';

const WORKSPACE = '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01';
const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
const INVOCATION_1 = '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03';
const INVOCATION_2 = '4c3f9d85-9d76-4f88-8a6b-4eadb05cbf04';
const PROFILE = '.agents/skills/spec-writer/SKILL.md';
const TEXT = 'Ask first.\n';
const SHA = sha256Hex(TEXT);
const writer: AgentActor = {
  class: 'agent',
  details: { archetype: 'spec-writer', provider: 'claude', sessionId: 'session-a' },
};

let seeded: ExecutionCatalogue;

beforeAll(async () => {
  seeded = await seedExecutionCatalogue();
});

/** The seeded catalogue whose spec-writer archetype names {@link PROFILE}. */
function withProfile(catalogue: ExecutionCatalogue): ExecutionCatalogue {
  return new Proxy(catalogue, {
    get(target, property, receiver) {
      if (property === 'archetype') {
        return (id: string): AgentArchetype | undefined => {
          const found = target.archetype(id);

          return found && id === 'spec-writer' ? { ...found, profile: PROFILE } : found;
        };
      }

      const value: unknown = Reflect.get(target, property, receiver);

      return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
    },
  });
}

type SingleFile = ContextFileFact & { readonly spelled?: string };

/** Agent dependencies whose checkout answers `files` for a path, and records what was asked. */
function setup(files: Record<string, SingleFile | undefined>) {
  const built = memoryAgentDependencies(withProfile(seeded), ATTEMPT_ID);
  const asked: string[] = [];
  built.dependencies.context.singleFile = (_specId, path) => {
    asked.push(path);

    return Promise.resolve(files[path]);
  };

  built.dependencies.context.singleFileText = () => Promise.resolve(TEXT);

  return { ...built, asked };
}

const startInput = (overrides: Partial<StartAgentAttemptInput> = {}): StartAgentAttemptInput => ({
  subject: specification,
  archetype: 'feature',
  actor: writer,
  expected: { step: 'requirements' },
  workspaceId: WORKSPACE,
  turn: { invocationId: INVOCATION_1, turnId: 'turn-1' },
  ...overrides,
});

describe('the agent profile of an agent attempt', () => {
  it('is resolved in the checkout at the start, at Continue and for a retried brief', async () => {
    const { dependencies, asked } = setup({
      [PROFILE]: { path: PROFILE, bytes: 42, sha256: SHA },
    });
    const expected = { archetype: 'spec-writer', path: PROFILE, bytes: 42, sha256: SHA };

    const started = await startAgentAttempt(dependencies, startInput());
    expect(started.context.agent.profile).toEqual(expected);
    // The step context keeps the definition's path; the agent part carries the resolved file.
    expect(started.context.archetype?.profile).toBe(PROFILE);

    const continued = await startAgentAttempt(
      dependencies,
      startInput({
        expected: { step: 'requirements', attempt: 1 },
        turn: { invocationId: INVOCATION_2, turnId: 'turn-2' },
      }),
    );
    expect(continued.kind).toBe('resumed');
    expect(continued.context.agent.profile).toEqual(expected);

    const retried = await resumeAgentTurnContext(dependencies, {
      subject: specification,
      attemptId: ATTEMPT_ID,
      invocationId: INVOCATION_2,
    });
    expect(retried.agent.profile).toEqual(expected);
    expect(asked.filter((path) => path === PROFILE).length).toBeGreaterThanOrEqual(3);
  });

  it.each<[string, SingleFile | undefined, string]>([
    ['missing (or a folder)', undefined, 'Update the branch from its integration branch'],
    [
      'spelled in another letter case',
      { path: PROFILE, bytes: 42, sha256: SHA, spelled: '.agents/skills/Spec-Writer/SKILL.md' },
      'differs in letter case from the file in the checkout, .agents/skills/Spec-Writer/SKILL.md',
    ],
    ['too large to hash', { path: PROFILE, bytes: 9 * 1024 * 1024 }, 'Shorten it'],
  ])(
    'refuses the start when the profile is %s, before the owner commit, writing nothing',
    async (_name, fact, fix) => {
      const { dependencies, workflow, journal, state } = setup({ [PROFILE]: fact });
      // The owner's workflow state waits for its commit: a refused start must not make it.
      state.ownerWorkflowState = ['specs/active/feature/.execution/run.yaml'];
      const position = await positionOf(workflow, specification);

      const refusal = (await startAgentAttempt(dependencies, startInput()).then(
        () => ({ code: 'started', message: '' }),
        (error: unknown) => error,
      )) as { code: string; message: string };

      expect(refusal).toMatchObject({ code: 'WORKFLOW_NOT_CONFIGURED' });
      expect(refusal.message).toContain(PROFILE);
      expect(refusal.message).toContain('"spec-writer"');
      expect(refusal.message).toContain(fix);
      expect(state.ownerChanges).toEqual([]);
      expect([...journal.journals.values()]).toEqual([]);
      expect(await positionOf(workflow, specification)).toEqual(position);
      expect((await workflow.store.read(SPEC)).specification?.value.run?.attempts ?? []).toEqual(
        [],
      );
    },
  );

  it('refuses a Continue once the profile is gone from the checkout', async () => {
    const files: Record<string, SingleFile | undefined> = {
      [PROFILE]: { path: PROFILE, bytes: 42, sha256: SHA },
    };
    const { dependencies } = setup(files);
    await startAgentAttempt(dependencies, startInput());
    files[PROFILE] = undefined;

    await expect(
      startAgentAttempt(
        dependencies,
        startInput({
          expected: { step: 'requirements', attempt: 1 },
          turn: { invocationId: INVOCATION_2, turnId: 'turn-2' },
        }),
      ),
    ).rejects.toMatchObject({
      code: 'WORKFLOW_NOT_CONFIGURED',
      message: expect.stringContaining('add the file if no branch has it yet') as unknown,
    });
  });

  it('is absent, and nothing is looked up, when the archetype names no profile', async () => {
    const built = memoryAgentDependencies(seeded, ATTEMPT_ID);
    const started = await startAgentAttempt(built.dependencies, startInput());

    expect(started.context.agent.profile).toBeUndefined();
  });
});

describe('agentProfileProblem, before the owner starts an agent', () => {
  it('says why the profile cannot be used, and nothing when it can or the archetype names none', async () => {
    const files: Record<string, SingleFile | undefined> = {};
    const { dependencies } = setup(files);
    const catalogue = withProfile(seeded);

    expect(
      await agentProfileProblem(catalogue, dependencies.context, SPEC, 'spec-writer'),
    ).toContain(`The agent profile of the archetype "spec-writer", ${PROFILE}, is not a file`);
    files[PROFILE] = { path: PROFILE, bytes: 42, sha256: SHA };
    expect(
      await agentProfileProblem(catalogue, dependencies.context, SPEC, 'spec-writer'),
    ).toBeUndefined();
    expect(
      await agentProfileProblem(catalogue, dependencies.context, SPEC, 'implementer'),
    ).toBeUndefined();
  });
});
