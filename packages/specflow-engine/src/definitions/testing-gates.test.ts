import { describe, expect, it } from 'vitest';

import { withoutWorkflowGates, withWorkflowGate, workflowGate } from './testing-gates';

const WORKFLOW = [
  'id: w',
  'steps:',
  '  - id: plan',
  '    kind: work',
  '    to: { step: done }',
  '    exitGates:',
  '      - id: first',
  '        type: notes',
  '      - id: second',
  '        type: notes',
  '        scope: all',
  '  - id: done',
  '    kind: work',
  '',
].join('\n');

describe('workflow gate edits for tests', () => {
  it('removes gates by id, drops an emptied list, keeps every other line, fails on an unknown id', () => {
    expect(withoutWorkflowGates(WORKFLOW, ['first'])).toBe(
      WORKFLOW.replace('      - id: first\n        type: notes\n', ''),
    );
    expect(withoutWorkflowGates(WORKFLOW, ['first', 'second'])).not.toContain('exitGates');
    expect(withoutWorkflowGates(WORKFLOW, ['first', 'second'])).toContain(
      '    to: { step: done }\n',
    );
    expect(() => withoutWorkflowGates(WORKFLOW, ['missing'])).toThrow('declares no gate missing');
  });

  it('adds a gate back first in a step, with or without its list', () => {
    const gate = workflowGate(WORKFLOW, 'second');
    expect(gate).toEqual({ id: 'second', type: 'notes', scope: 'all' });
    const without = withoutWorkflowGates(WORKFLOW, ['second']);
    expect(withWorkflowGate(without, 'plan', gate)).toContain(
      '    exitGates:\n      - id: second\n        type: notes\n        scope: all\n      - id: first\n',
    );
    expect(withWorkflowGate(WORKFLOW, 'done', gate)).toContain(
      '  - id: done\n    exitGates:\n      - id: second\n',
    );
    expect(() => withWorkflowGate(WORKFLOW, 'nope', gate)).toThrow('no step nope');
  });
});
