import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import {
  SPEC,
  positionOf,
  seedExecutionCatalogue,
  specification,
} from '../operations/operations.test-support';
import { createFilesystemWorkflowStoreForTest } from '../state/filesystem-store';
import {
  hasPendingExecutionChange,
  pendingExecutionChangeSummary,
} from '../state/pending-task-change';
import { agentAttemptBindingOf } from '../state/model';
import { memoryAgentDependencies } from './memory.test-support';
import { attemptInvocations } from './finalize/attempt-commit/selection';
import type { AppliedTurnSettings } from './attempt-configuration';
import { recoverAgentAttempts } from './recovery';
import { startAgentAttempt } from './start';

const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
const INVOCATION = '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03';
const SECOND = '4c3f9d85-9d76-4f88-8a6b-4ead805cbf14';
const THIRD = '5d40ae96-ae87-4099-9b7c-5fbe916dc025';
const RUN_FILE = '.execution/specification.yaml';

let catalogue: ExecutionCatalogue;
let root: string;

beforeEach(async () => {
  catalogue ??= await seedExecutionCatalogue();
  root = await realpath(await mkdtemp(join(tmpdir(), 'agent-recovery-')));
  await mkdir(join(root, 'specification'));
});

afterEach(() => rm(root, { recursive: true, force: true }));

/** The agent operations over the store on disk, whose changes `recorded` lists with their Turn. */
function onDisk() {
  const fake = memoryAgentDependencies(catalogue, ATTEMPT_ID);
  const stateRoot = join(root, 'state');
  const recorded: { turn: string | undefined; paths: string[] }[] = [];
  const stop = { at: undefined as 'before the files' | 'before their record' | undefined };
  const stoppedAt = (point: typeof stop.at) =>
    stop.at === point ? Promise.reject(new Error('stopped')) : Promise.resolve();
  const store = (turn?: string) =>
    createFilesystemWorkflowStoreForTest(
      {
        stateRoot,
        specificationDirectory: () => Promise.resolve(join(root, 'specification')),
        commits: {
          admit: () =>
            Promise.resolve({
              record: (_summary, writes) => {
                recorded.push({ turn, paths: writes.map(({ path }) => path) });

                return Promise.resolve();
              },
            }),
        },
      },
      () => stoppedAt('before the files'),
      { beforeRecord: () => stoppedAt('before their record') },
    );
  const dependencies = {
    ...fake.dependencies,
    workflow: { ...fake.dependencies.workflow, store: store() },
    attributedStore: store,
    pendingChange: (specId: string) => pendingExecutionChangeSummary(stateRoot, specId),
  };

  return {
    dependencies,
    journal: fake.journal,
    recorded,
    stop,
    start: () =>
      startAgentAttempt(dependencies, {
        subject: specification,
        archetype: 'feature',
        actor: {
          class: 'agent',
          details: { archetype: 'spec-writer', provider: 'claude', sessionId: 'session-a' },
        },
        expected: { step: 'requirements' },
        workspaceId: '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01',
        turn: { invocationId: INVOCATION, turnId: 'turn-1' },
      }),
    /** Continue of the attempt in another mode. */
    goOn: (invocationId: string, mode: NonNullable<AppliedTurnSettings['workMode']>['mode']) =>
      startAgentAttempt(dependencies, {
        subject: specification,
        archetype: 'feature',
        actor: {
          class: 'agent',
          details: { archetype: 'spec-writer', provider: 'claude', sessionId: 'session-a' },
        },
        expected: { step: 'requirements', attempt: 1 },
        workspaceId: '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01',
        turn: { invocationId, turnId: invocationId },
        applied: { workMode: { mode } },
      }),
    pending: () => hasPendingExecutionChange(stateRoot, SPEC),
  };
}

describe('the change of a start that was cut short', () => {
  it.each(['before the files', 'before their record'] as const)(
    'is finished as the change of its Turn, once (stopped %s)',
    async (point) => {
      const { dependencies, recorded, stop, start, pending } = onDisk();
      stop.at = point;
      await expect(start()).rejects.toThrow('stopped');
      stop.at = undefined;
      expect(await pending()).toBe(true);
      expect(recorded).toEqual([]);

      expect((await recoverAgentAttempts(dependencies)).failed).toEqual([]);
      await recoverAgentAttempts(dependencies);

      expect(await pending()).toBe(false);
      expect(recorded).toHaveLength(1);
      expect(recorded[0]).toMatchObject({ turn: INVOCATION });
      expect(recorded[0]!.paths).toContain(RUN_FILE);
      expect(await positionOf(dependencies.workflow, specification)).toMatchObject({
        state: 'active',
        step: 'requirements',
        attempt: 1,
      });
    },
  );

  it('is one of the attempt, whichever of its Turns it is recorded for', async () => {
    const { dependencies, journal, recorded, stop, start, goOn, pending } = onDisk();
    await start();
    recorded.length = 0;
    stop.at = 'before the files';
    await expect(goOn(SECOND, 'read-only')).rejects.toThrow('stopped');
    // The recovery at the next start failed too, and the owner continued: the same settings, so this
    // Turn writes nothing of its own.
    stop.at = undefined;
    await goOn(THIRD, 'read-only');
    expect(await pending()).toBe(true);

    expect((await recoverAgentAttempts(dependencies)).failed).toEqual([]);
    expect(await pending()).toBe(false);
    // Turn 2 made the change and Turn 3 is named, only in the local ledger. The commit of the attempt
    // takes what any of its Turns wrote.
    expect(recorded).toMatchObject([{ turn: THIRD }]);
    expect(attemptInvocations((await journal.read(ATTEMPT_ID))!)).toEqual(
      new Set([INVOCATION, SECOND, THIRD]),
    );
    const [attempt] = (await dependencies.workflow.store.read(SPEC)).specification!.value.run
      .attempts;
    expect(agentAttemptBindingOf(attempt)?.configurationChanges).toMatchObject([
      { workMode: { mode: 'read-only' } },
    ]);
  });

  it('is left alone when another operation made it, or another attempt is the active one', async () => {
    const { dependencies, journal, recorded, stop, start, pending } = onDisk();
    stop.at = 'before their record';
    await expect(start()).rejects.toThrow('stopped');
    stop.at = undefined;

    await recoverAgentAttempts({
      ...dependencies,
      pendingChange: () => Promise.resolve('create task api'),
    });
    expect(await pending()).toBe(true);

    // What a start stopped before its run left behind: the same step and number, another attempt.
    const own = (await journal.read(ATTEMPT_ID))!;
    const orphan = { ...own, operationId: INVOCATION };
    journal.journals.clear();
    await journal.publish(orphan);
    await recoverAgentAttempts(dependencies);
    expect(await pending()).toBe(true);
    expect(recorded).toEqual([]);
  });
});
