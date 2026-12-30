import { describe, expect, it } from 'vitest';
import { branchUpdateProgressSteps, updateStepOf } from './UpdateProgress';

const statuses = (stage: string | undefined) =>
  branchUpdateProgressSteps(stage, 'main').map((step) => `${step.id}:${step.status}`);

describe('Update branch progress', () => {
  it('checks the branch until the Engine reserved the update', () => {
    expect(statuses(undefined)).toEqual([
      'checking:running',
      'merging:pending',
      'committing:pending',
    ]);
  });

  it('follows the journal stages to the merge commit', () => {
    expect(statuses('reserved')).toEqual([
      'checking:done',
      'merging:running',
      'committing:pending',
    ]);
    expect(statuses('merge-initiated')).toEqual([
      'checking:done',
      'merging:running',
      'committing:pending',
    ]);
    expect(statuses('commit-initiated')).toEqual([
      'checking:done',
      'merging:done',
      'committing:running',
    ]);
    expect(statuses('completed')).toEqual(['checking:done', 'merging:done', 'committing:done']);
  });

  it('makes the merge commit while a finished resolution is staged', () => {
    expect(updateStepOf('staging')).toBe('committing');
  });

  it('never says the merge was clean for a merge that stopped in conflicts', () => {
    expect(updateStepOf('conflicts')).toBe('merging');
  });

  it('names a step by its title', () => {
    const [, merging] = branchUpdateProgressSteps(undefined, 'main');
    expect(merging).toEqual({
      id: 'merging',
      label: { key: 'git.branchUpdate.progress.merging.title', values: { integration: 'main' } },
      status: 'pending',
    });
  });
});
