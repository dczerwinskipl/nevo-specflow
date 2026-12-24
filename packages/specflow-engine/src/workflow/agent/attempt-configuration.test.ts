// What an agent attempt worked with (ADR 0041): recorded by its start, kept when the archetype or the
// profile changes afterwards.
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { sha256Hex } from '../../hash';
import type { ExecutionCatalogue } from '../definitions/catalogue';
import type { AgentArchetype } from '../definitions/model';
import { answerFinding } from '../operations/answer-finding';
import { listFindings } from '../operations/decide-finding';
import { finishStep } from '../operations/finish';
import {
  SPEC,
  owner,
  positionOf,
  seedExecutionCatalogue,
  specification,
  startSpecification,
  work,
} from '../operations/operations.test-support';
import { returnToStep } from '../operations/return';
import { createFilesystemWorkflowStore } from '../state/filesystem-store';
import { withoutDefinition, writeRunFiles } from '../state/run-files.test-support';
import { agentAttemptBindingOf, type AgentActor } from '../state/model';
import { readWorkflowHistory } from './history/workflow';
import { memoryAgentDependencies } from './memory.test-support';
import { finalizeAgentAttempt } from './finalize/finalize';
import { proposeAgentFinish } from './proposal/propose';
import type { AppliedTurnSettings } from './attempt-configuration';
import { resumeAgentTurnContext, startAgentAttempt } from './start';

const WORKSPACE = '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01';
const ATTEMPTS = [
  '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02',
  '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d03',
] as const;
const INVOCATIONS = [
  '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03',
  '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae04',
  '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae05',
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
    /** The project no longer defines the archetype. */
    gone: false,
    /** The profile file in the checkout. */
    text: '# Writer\r\nFirst version.\r\n',
    /** The file at the time its text is read, when it differs from the one briefed. */
    textAtRead: undefined as string | undefined,
    /** The profile and the instructions in `HEAD`: as given by default, `null` when not committed. */
    committed: {} as { profile?: string | null; instructions?: string | null },
    /** What the Runtime starts a Turn with. */
    applied: applied as AppliedTurnSettings,
  };
  const fixture = memoryAgentDependencies(
    {
      ...seeded,
      archetype: (id) => {
        const found = seeded.archetype(id);

        if (now.gone) {
          return undefined;
        }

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

  dependencies.context.committedText = () =>
    Promise.resolve(orNone(now.committed.profile, now.text));
  dependencies.context.committedInstructions = () =>
    Promise.resolve(orNone(now.committed.instructions, now.archetype.instructions));

  const start = async (step: string, index: 0 | 1 | 2, attempt?: number) => {
    const invocationId = INVOCATIONS[index];
    Object.assign(dependencies, { newId: () => ATTEMPTS[index === 1 ? 1 : 0] });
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
      ...(attempt === undefined ? { launch: { session: { kind: 'fresh' }, effort: 'high' } } : {}),
      applied: now.applied,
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

const orNone = (given: string | null | undefined, fallback: string | undefined) =>
  given === undefined ? fallback : (given ?? undefined);
const role = (text: string) => ({ sha256: sha256Hex(text), text });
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
        instructions: role('Decide yourself.'),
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
        instructions: role('Ask before you assume.'),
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
    expect(agent).toHaveProperty('configuration.instructions.text', 'Ask before you assume.');
  });

  it('keeps the start and adds what a continued Turn was started with instead, once', async () => {
    const { now, start, history, workflow } = setup();
    await start('requirements', 0);
    const stored = async () => (await workflow.store.read(SPEC)).specification!;
    const recorded = async () => agentAttemptBindingOf((await stored()).value.run.attempts.at(-1))!;
    const first = await recorded();
    expect(first.configuration?.instructions).toEqual(role('Ask before you assume.'));

    // Nothing differs: nothing is written.
    const { revision } = await stored();
    expect((await start('requirements', 1, 1)).result.kind).toBe('resumed');
    expect((await stored()).revision).toBe(revision);

    now.archetype = { instructions: 'Decide yourself.', sessionPolicy: 'fresh', profile: PROFILE };
    now.text = 'Another profile.';
    now.applied = { ...applied, workMode: { mode: 'read-only' } };
    await start('requirements', 2, 1);

    const profile = { path: PROFILE, sha256: sha256Hex('Another profile.') };
    const change = {
      at: expect.any(String) as string,
      instructions: role('Decide yourself.'),
      profile,
      sessionPolicy: 'fresh',
      workMode: { mode: 'read-only' },
    };
    expect(await recorded()).toEqual({ ...first, configurationChanges: [change] });
    const [item] = await history();
    expect(item).toMatchObject({
      configuration: {
        instructions: role('Ask before you assume.'),
        profile: { text: lf('# Writer\r\nFirst version.\r\n') },
        changes: [{ ...change, profile: { ...profile, text: 'Another profile.' } }],
      },
    });
  });

  it('adds what the first Turn is started with when its dispatch is completed after a change', async () => {
    const { now, start, workflow, dependencies } = setup();
    await start('requirements', 0);
    const recorded = async () =>
      agentAttemptBindingOf(
        (await workflow.store.read(SPEC)).specification!.value.run.attempts.at(-1),
      )?.configurationChanges;
    const permissions = { source: 'default', allow: ['Bash(git status *)'] } as const;
    now.archetype = { instructions: 'Ask before you assume.', sessionPolicy: 'own' };
    const retry = () =>
      resumeAgentTurnContext(dependencies, {
        subject: specification,
        attemptId: ATTEMPTS[0],
        invocationId: INVOCATIONS[0],
        applied: { ...applied, permissions },
      });

    await retry();
    const changes = [{ at: expect.any(String) as string, permissions, removed: ['profile'] }];
    expect(await recorded()).toEqual(changes);

    // The same retry again starts it with the same settings.
    await retry();
    expect(await recorded()).toEqual(changes);
  });

  it('records the session policy of each later Turn that is started with another one', async () => {
    const { now, start, workflow, dependencies } = setup();
    await start('requirements', 0);
    const recorded = async () =>
      agentAttemptBindingOf(
        (await workflow.store.read(SPEC)).specification!.value.run.attempts.at(-1),
      )!;
    // A retried dispatch of the same Turn, with the project's archetype as it is then.
    const turn = async (archetype: Partial<AgentArchetype>) => {
      now.archetype = { ...now.archetype, ...archetype };
      await resumeAgentTurnContext(dependencies, {
        subject: specification,
        attemptId: ATTEMPTS[0],
        invocationId: INVOCATIONS[0],
        applied,
      });
    };

    const at = expect.any(String) as string;

    await turn({ sessionPolicy: 'own' });
    expect(await recorded()).not.toHaveProperty('configurationChanges');

    await turn({ sessionPolicy: 'fresh' });
    // An edit no Turn is started with is not part of the history.
    const { sessionPolicy: _policy, ...rest } = now.archetype;
    now.archetype = rest;
    await turn({ sessionPolicy: 'own' });
    // Taken out of the definition: the default applies.
    now.archetype = rest;
    await turn({});
    await turn({});
    expect(await recorded()).toMatchObject({
      configuration: { sessionPolicy: 'own' },
      configurationChanges: [
        { at, sessionPolicy: 'fresh' },
        { at, sessionPolicy: 'own' },
        { at, sessionPolicy: 'any' },
      ],
    });

    // The archetype itself is gone.
    now.gone = true;
    await turn({});
    expect((await recorded()).configurationChanges?.at(-1)).toEqual({
      at,
      removed: ['archetype', 'instructions', 'profile', 'sessionPolicy'],
    });
  });

  it('refuses to brief a Turn of an attempt that is no longer the active one, and records nothing', async () => {
    const { now, complete, start, workflow, dependencies } = setup();
    await complete('requirements', 0);
    await start('specification', 1);
    const run = async () => (await workflow.store.read(SPEC)).specification!.value.run;
    const before = await run();
    now.archetype = { instructions: 'Decide yourself.' };

    await expect(
      resumeAgentTurnContext(dependencies, {
        subject: specification,
        attemptId: ATTEMPTS[0],
        invocationId: INVOCATIONS[0],
        applied,
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_ATTEMPT_MISMATCH' });
    expect(await run()).toEqual(before);
  });

  it('keeps the answers a person saved in a run of the version before, through every later Turn', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'saved-answers-')));
    const directory = join(root, 'specs', 'one');
    await mkdir(directory, { recursive: true });
    await mkdir(join(root, 'state'));
    const { now, start, workflow, dependencies } = setup();
    // The owner answers F1, raised by the second step, in their open attempt of the first one.
    await work(workflow, specification, {}, owner);
    await work(
      workflow,
      specification,
      { findings: [{ place: 'a.md', severity: 'blocking', text: 'The limit is missing.' }] },
      owner,
    );
    await returnToStep(workflow, {
      subject: specification,
      step: 'requirements',
      feedback: 'Once more.',
      actor: owner,
    });
    await startSpecification(workflow, owner);
    await answerFinding(workflow, {
      subject: specification,
      finding: 'F1',
      answer: { kind: 'addressed', text: 'Added by hand.' },
      actor: owner,
    });
    const findings = async () => (await listFindings(workflow, specification)).findings;
    const saved = await findings();
    expect(saved).toMatchObject([{ answers: [{ text: 'Added by hand.', actor: owner }] }]);

    // The same run as SpecFlow stored it before runs carried their definition.
    const { value } = (await workflow.store.read(SPEC)).specification!;
    await writeRunFiles(directory, withoutDefinition(value));
    const state = () => readFile(join(directory, '.execution', 'specification.yaml'), 'utf8');
    expect(await state()).toMatch(/^version: 4$/mu);
    const store = createFilesystemWorkflowStore({
      stateRoot: join(root, 'state'),
      specificationDirectory: () => Promise.resolve(directory),
    });
    Object.assign(workflow, { store });
    Object.assign(dependencies.workflow, { store });
    expect(await findings()).toEqual(saved);

    await finishStep(workflow, {
      subject: specification,
      step: 'requirements',
      attempt: 2,
      input: {},
      actor: owner,
    });
    expect(await state()).toMatch(/^version: 5$/mu);
    // From here on the run is read with the definition it carries.
    Object.assign(workflow.catalogue, { workflow: () => undefined });

    await start('specification', 0);
    now.applied = { ...applied, workMode: { mode: 'read-only' } };
    expect((await start('specification', 1, 2)).result.kind).toBe('resumed');
    now.archetype = { instructions: 'Decide yourself.' };
    const retried = await resumeAgentTurnContext(dependencies, {
      subject: specification,
      attemptId: ATTEMPTS[0],
      invocationId: INVOCATIONS[1],
      applied: now.applied,
    });

    expect(retried.findings?.open).toEqual(saved);
    expect(await findings()).toEqual(saved);
    const { attempts } = (await workflow.store.read(SPEC)).specification!.value.run;
    expect(attempts.at(-2)?.hostData).toEqual(value.run.attempts.at(-1)?.hostData);
    expect(agentAttemptBindingOf(attempts.at(-1))?.configurationChanges).toMatchObject([
      { workMode: { mode: 'read-only' } },
      { instructions: role('Decide yourself.'), removed: ['profile'] },
    ]);
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it.each([
    ['changed since the last commit', '# Writer\nThe committed one.\n', 'Another instruction.'],
    ['not committed, or Git cannot tell', null, null],
  ])(
    'records only the digest of a profile and of instructions that are %s',
    async (_case, profile, instructions) => {
      const { now, complete, history, workflow } = setup();
      now.committed = { profile, instructions };
      await complete('requirements', 0);

      const [item] = await history();
      expect(item).toHaveProperty('configuration', {
        archetype: { id: 'spec-writer', title: 'Spec writer' },
        instructions: { sha256: sha256Hex('Ask before you assume.'), textLeftOut: true },
        sessionPolicy: 'own',
        profile: { path: PROFILE, sha256: sha256Hex(lf(now.text)), textLeftOut: true },
        effort: 'high',
        ...applied,
      });
      expect(JSON.stringify(workflow.store.applied)).not.toMatch(/First version|Ask before/u);
      expect(
        await workflow.store.readRunProfile(SPEC, {}, sha256Hex(lf(now.text))),
      ).toBeUndefined();
    },
  );

  it.each(['# Writer\nFirst version.\n', '# Writer\r\nFirst version.\r\n'])(
    'takes a text that differs from the committed one only in its line ends for the same: %j',
    async (committed) => {
      const { now, complete, history } = setup();
      now.archetype = { ...now.archetype, instructions: 'One.\r\nTwo.\r\n' };
      now.committed = { profile: committed, instructions: 'One.\nTwo.\n' };
      await complete('requirements', 0);

      expect((await history())[0]).toMatchObject({
        configuration: {
          instructions: role('One.\nTwo.\n'),
          profile: { text: '# Writer\nFirst version.\n' },
        },
      });
    },
  );

  it('tells a text left out on purpose from one the run has lost', async () => {
    const { complete, history, workflow } = setup();
    await complete('requirements', 0);
    workflow.store.readRunProfile = () => Promise.resolve(undefined);

    const [item] = await history();
    expect(item).toHaveProperty('configuration.profile', {
      path: PROFILE,
      sha256: sha256Hex('# Writer\nFirst version.\n'),
    });
  });

  it('judges the texts of each Turn alone, and adds none to an earlier record', async () => {
    const { now, start, history } = setup();
    now.committed = { profile: null, instructions: null };
    await start('requirements', 0);
    const [profile, instructions] = [sha256Hex(lf(now.text)), sha256Hex('Ask before you assume.')];

    // Committed before the next Turn: that Turn records them.
    now.committed = {};
    await start('requirements', 1, 1);
    // The same texts once more, not confirmed this time: the record says them already.
    now.committed = { profile: null, instructions: null };
    await start('requirements', 2, 1);

    const [item] = await history();
    expect(item).toMatchObject({
      configuration: {
        instructions: { sha256: instructions, textLeftOut: true },
        profile: { path: PROFILE, sha256: profile, textLeftOut: true },
        changes: [
          {
            at: expect.any(String) as string,
            instructions: role('Ask before you assume.'),
            profile: { path: PROFILE, sha256: profile, text: lf(now.text) },
          },
        ],
      },
    });
    expect(item).not.toHaveProperty('configuration.profile.text');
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
