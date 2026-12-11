import { Value } from 'typebox/value';
import { describe, expect, it } from 'vitest';

import { HeldTaskBlocksSchema, WorkflowOutlineSchema } from './projection';

describe('HeldTaskBlocksSchema', () => {
  it('names at least what the held Task holds up', () => {
    expect(Value.Check(HeldTaskBlocksSchema, { taskIds: ['web'] })).toBe(true);
    expect(Value.Check(HeldTaskBlocksSchema, { finish: 'acceptance' })).toBe(true);
    expect(Value.Check(HeldTaskBlocksSchema, { taskIds: ['web'], finish: 'acceptance' })).toBe(
      true,
    );
    expect(Value.Check(HeldTaskBlocksSchema, {})).toBe(false);
    expect(Value.Check(HeldTaskBlocksSchema, { taskIds: [] })).toBe(false);
  });
});

describe('WorkflowOutlineSchema', () => {
  const steps = [
    { step: 'draft', title: 'Draft', kind: 'work', position: 1 },
    { step: 'wait', title: 'Execute tasks', kind: 'wait', position: 2 },
  ];

  it('carries every declared step with its kind and position', () => {
    expect(Value.Check(WorkflowOutlineSchema, { stepCount: 2, steps })).toBe(true);
    expect(Value.Check(WorkflowOutlineSchema, { stepCount: 2 })).toBe(false);
    expect(
      Value.Check(WorkflowOutlineSchema, {
        stepCount: 2,
        steps: [{ ...steps[0], kind: 'phase' }],
      }),
    ).toBe(false);
  });
});
