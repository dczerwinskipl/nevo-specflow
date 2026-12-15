import { describe, expect, it } from 'vitest';

import type { SpecificationAttemptCommitWait } from '../../specs/uncommitted/attempts';
import { assertNoHeldSuspensionOfTasks } from './held-suspension';

const SPEC = '0b9d2f9e-4f1c-4a8e-9d55-5f2b6c1a7e10';
const wait = {
  reason: 'held-suspension',
  attemptId: 'a1',
  subject: { specId: SPEC, taskId: 'api' },
  step: 'implement',
  attempt: 1,
  stepTitle: 'Implement',
} as SpecificationAttemptCommitWait;
const holds = { heldSuspensions: () => Promise.resolve([{ wait }]) };

describe('a Task decision while its attempt holds a suspension', () => {
  it('is refused naming Confirm, Reject and Take over (the owner’s and a step’s decisions alike)', async () => {
    const refused = assertNoHeldSuspensionOfTasks(holds as never, SPEC, [
      { taskId: 'api', status: 'cancelled' },
    ]);
    await expect(refused).rejects.toMatchObject({ code: 'WORKFLOW_SUSPENSION_HELD' });
    await expect(refused).rejects.toThrow(/Task "api" cannot go cancelled/u);
    await expect(refused).rejects.toThrow(
      /Confirm the suspension.*reject it.*take the attempt over/u,
    );
  });

  it('leaves the other Tasks, and reads nothing without a decision the attempt blocks', async () => {
    await expect(
      assertNoHeldSuspensionOfTasks(holds as never, SPEC, [{ taskId: 'docs', status: 'on-hold' }]),
    ).resolves.toBeUndefined();
    let reads = 0;
    await assertNoHeldSuspensionOfTasks(
      {
        heldSuspensions: () => {
          reads += 1;

          return Promise.resolve([]);
        },
      },
      SPEC,
      [],
    );
    expect(reads).toBe(0);
  });
});
