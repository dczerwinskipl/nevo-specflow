import { randomUUID } from 'node:crypto';
import { access } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

import { it } from 'vitest';

import { abandonWorkspaceExecutionAdmission, admitWorkspaceExecution } from '../../src/execution';
import {
  abortBranchUpdate,
  recordBranchUpdateResolverAgentInLock,
} from '../../src/specs/branch-update';
import { openSpecFlowEngine } from '../../src/testing';
import { writeProcessMarker } from '../support/process-worker';

/**
 * The other process of the branch update race tests: on the same Project Home and state root, it
 * admits the resolver Session's Turn bound to the update (`admit`) or aborts the update (`abort`),
 * once the parent's `go` file exists when one is named, and writes what happened to its marker.
 */
interface WorkerInput {
  readonly mode: 'admit' | 'abort';
  readonly specId: string;
  readonly operationId: string;
  readonly workspaceId: string;
  readonly go?: string;
}

async function until(path: string): Promise<void> {
  for (;;) {
    try {
      await access(path);

      return;
    } catch {
      await sleep(5);
    }
  }
}

it.skipIf(process.env.NEVO_BRANCH_UPDATE_WORKER !== '1')(
  'branch update in another process',
  async () => {
    const input = JSON.parse(process.env.NEVO_BRANCH_UPDATE_INPUT!) as WorkerInput;
    const marker = process.env.NEVO_BRANCH_UPDATE_MARKER!;
    const engine = await openSpecFlowEngine({ cwd: process.env.NEVO_BRANCH_UPDATE_ROOT! });
    await writeProcessMarker(marker + '.ready', JSON.stringify({ pid: process.pid }));
    if (input.go !== undefined) {
      await until(input.go);
    }

    const id = { specId: input.specId, operationId: input.operationId };
    const run = async (): Promise<string> => {
      if (input.mode === 'abort') {
        return (await abortBranchUpdate(engine, { ...id, confirmDestructive: true })).operation
          .stage;
      }

      const target = { specId: input.specId, workspaceId: input.workspaceId };
      const turn = {
        operationId: randomUUID(),
        ownerId: 'session-1',
        binding: 'b'.repeat(64),
        branchUpdateOperationId: input.operationId,
      };
      await admitWorkspaceExecution(engine, turn, target, {
        beforePublish: () =>
          recordBranchUpdateResolverAgentInLock(engine, {
            operationId: input.operationId,
            sessionId: 'session-1',
            turnId: 'turn-other-process',
            provider: 'claude-code',
          }),
      });
      await abandonWorkspaceExecutionAdmission(engine, turn, target);

      return 'admitted';
    };

    const outcome = await run().then(
      (stage) => ({ outcome: 'done', stage }),
      (error: unknown) => ({
        outcome: 'refused',
        code: (error as { code?: unknown }).code,
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    await writeProcessMarker(marker, JSON.stringify({ pid: process.pid, ...outcome }));
  },
  120000,
);
