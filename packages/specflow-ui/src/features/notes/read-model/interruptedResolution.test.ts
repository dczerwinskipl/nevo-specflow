import { describe, expect, it } from 'vitest';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/notes';
import type { WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import { interruptedResolutionOf, notesResolvedBy } from './interruptedResolution';

const entry = (status: 'open' | 'done' | 'rejected', attemptId = 'a1'): AgentNoteEntry =>
  ({
    note: { id: `n-${status}`, title: `Note ${status}` },
    state: { status, statusEventId: 'e1' },
    events: [{ id: 'e1', author: { kind: 'attempt', attemptId, taskId: 't1' } }],
  }) as unknown as AgentNoteEntry;

const historyWith = (ended: string, commit: Record<string, unknown>): WorkflowHistory['items'] =>
  [{ kind: 'attempt', agent: { attemptId: 'a1', ended, work: { commit } } }] as never;

describe('interruptedResolutionOf', () => {
  it('marks a decision of an interrupted attempt by what backs it', () => {
    const sha = 'a'.repeat(40);
    expect(
      interruptedResolutionOf(
        entry('done'),
        historyWith('interrupted', { state: 'committed', sha }),
      ),
    ).toEqual({ work: 'committed', sha });
    expect(
      interruptedResolutionOf(
        entry('rejected'),
        historyWith('interrupted', { state: 'committed', by: 'owner', sha }),
      ),
    ).toEqual({ work: 'owner', sha });
    expect(
      interruptedResolutionOf(entry('done'), historyWith('interrupted', { state: 'none' })),
    ).toEqual({ work: 'none' });
    expect(
      interruptedResolutionOf(entry('done'), historyWith('interrupted', { state: 'failed' })),
    ).toEqual({ work: 'failed' });
  });

  it('marks a note its resolution planned in a Task: it reads open, and is decided', () => {
    const planned = entry('open');
    Object.assign(planned.state, { plan: { by: 'resolution', tasks: [] } });
    const items = historyWith('interrupted', { state: 'none' });
    expect(interruptedResolutionOf(planned, items)).toEqual({ work: 'none' });
    Object.assign(planned.state, { plan: { by: 'plan', tasks: [] } });
    expect(interruptedResolutionOf(planned, items)).toBeUndefined();
  });

  it('leaves open notes and other attempts’ decisions unmarked', () => {
    const items = historyWith('interrupted', { state: 'pending' });
    expect(interruptedResolutionOf(entry('open'), items)).toBeUndefined();
    expect(interruptedResolutionOf(entry('done', 'other'), items)).toBeUndefined();
    expect(
      interruptedResolutionOf(entry('done'), historyWith('finished', { state: 'committed' })),
    ).toBeUndefined();
    expect(notesResolvedBy([entry('done'), entry('open')], 'a1')).toEqual(['Note done']);
  });
});
