import type { BranchUpdateOperationView } from '@nevo/specflow-engine';
import { expect, it } from 'vitest';

import { resolverBrief } from './brief';

const F = 'f'.repeat(40);
const operation = {
  branch: 'spec/a',
  head: 'a'.repeat(40),
  integration: { branch: 'main', source: 'configured', commit: 'b'.repeat(40) },
  base: 'git',
  conflicts: [{ path: 'app.txt', kind: 'content' }],
} as unknown as BranchUpdateOperationView;
const merged = { changes: [{ headCommit: 'c'.repeat(40), mergeCommit: 'd'.repeat(40) }] };

/** The line that says what both sides are compared with. */
const base = (fields: Partial<BranchUpdateOperationView>) =>
  resolverBrief({ ...operation, ...fields }).split('\n')[6];

it('tells the agent what the two sides are compared with, and who decided what', () => {
  const bridge = { commit: F, startCommit: F };

  expect(base({})).toBe("- Base: Git's merge base of H and T.");
  expect(base({ base: 'start-point', bridge })).toContain('The owner asserted');
  // The host said so, not the owner.
  expect(base({ merged, bridge })).toBe(
    '- `main` already contains the work of this branch up to cccccccccccc, merged there as dddddddddddd. Do not add it a second time.',
  );
  expect(base({ merged: { ...merged, takenBack: 'keep' } })).toContain('decided to keep it');
  expect(base({ merged: { ...merged, takenBack: 'remove' } })).toContain('decided to remove it');
});
