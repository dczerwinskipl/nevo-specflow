import {
  BranchUpdateBlockerSchema,
  type BranchUpdateBlocker,
} from '@nevo/specflow-contracts/specs';
import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../i18n';
import { translateMessage } from '../../../i18n/message';
import { blockerText } from './blockerText';

const kinds = BranchUpdateBlockerSchema.properties.kind.anyOf.map(({ const: kind }) => kind);
const blocker = (
  kind: BranchUpdateBlocker['kind'],
  details: Partial<BranchUpdateBlocker> = {},
): BranchUpdateBlocker => ({ kind, summary: 'Engine.', reason: 'Engine.', remedy: '', ...details });
const { t } = createSpecFlowI18n('pl');
const say = (one: BranchUpdateBlocker, mergedUnknown = false) =>
  blockerText(one, {
    integration: { branch: 'main', source: 'configured', remote: 'origin' },
    ...(mergedUnknown ? { mergedUnknown: true } : {}),
  })
    ?.map((one) => translateMessage(t, one))
    .join(' ')
    .replaceAll('\u00a0', ' ');

describe('what holds an update', () => {
  // The checkout's own state names the Git operation.
  it.each(kinds.filter((kind) => kind !== 'git-operation-in-progress'))(
    '%s has words of its own',
    (kind) => {
      const text = say(blocker(kind, { paths: ['a.ts'], branch: 'feature/x' }));
      expect(text).toBeTruthy();
      expect(text).not.toMatch(/Engine|git\.branchUpdate|\{\{/);
    },
  );

  it('counts the files as the Engine sends them, those of agents too', () => {
    const repository = {
      kind: 'uncommitted-changes',
      count: 2,
      attempts: [{ count: 3 }],
    } as unknown as NonNullable<BranchUpdateBlocker['repository']>;
    expect(say(blocker('uncommitted-changes', { repository }))).toMatch(/^5 /);
    // Another state of the checkout under the same kind: only the Engine knows it.
    const other = { ...repository, kind: 'other' } as unknown as typeof repository;
    expect(say(blocker('uncommitted-changes', { repository: other }))).toBeUndefined();
  });

  it('says that a change of its records may be its own merge', () => {
    expect(say(blocker('spec-records-changed'))).toBe(
      'W main zmieniły się pliki SpecFlow tej specyfikacji. Zrób merge w Gicie.',
    );
    expect(say(blocker('spec-records-changed'), true)).toMatch(/Zrób fetch/);
  });
});
