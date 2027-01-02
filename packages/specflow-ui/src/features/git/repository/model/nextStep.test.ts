import { describe, expect, it } from 'vitest';
import type { ChangeRequest, MergeBlocker } from '@nevo/specflow-contracts/specs';
import { mergeOf, pullOf } from '../reads.stories-support';
import { nextStepOf, type OpenRequestStep, type NextStepFacts } from './nextStep';

const ci = (result: NonNullable<ChangeRequest['ci']>['result']) =>
  ({ ci: { result, required: true, passed: 4, total: 5 } }) as const;
const blocked = (...kinds: ('conflict' | 'behind' | 'review' | 'draft' | 'other')[]) => ({
  merge: mergeOf('blocked', { blockers: kinds.map((kind): MergeBlocker => ({ kind })) }),
});
const READY = { ...ci('passed'), headline: 'ready', merge: mergeOf('ready') } as const;

const step = ({
  pull,
  ...facts
}: Partial<Omit<NextStepFacts, 'pull'>> & { pull?: Partial<ChangeRequest> | null } = {}) =>
  nextStepOf({
    isBusy: false,
    files: 0,
    isDiverged: false,
    leftOut: 0,
    target: 'main',
    canMerge: true,
    canMarkReady: true,
    pull: pull === null ? undefined : pullOf({ ...READY, ...pull }),
    ...facts,
  });

describe('the next step of an open pull request', () => {
  it.each<[string, Parameters<typeof step>[0], OpenRequestStep | undefined]>([
    ['something works here', { isBusy: true, files: 3, leftOut: 2 }, undefined],
    ['uncommitted files', { files: 3, isDiverged: true, leftOut: 2 }, 'commit'],
    ['commits on both sides', { isDiverged: true, leftOut: 2 }, 'pull-and-merge'],
    ['commits it leaves out', { leftOut: 2, pull: blocked('conflict') }, 'push'],
    ['a conflict', { pull: { ...blocked('conflict'), ...ci('failed') } }, 'update'],
    ['a branch that is behind', { pull: { merge: undefined, headline: 'behind' } }, 'update'],
    ['a conflict with another base', { pull: { ...blocked('conflict'), base: 'release' } }, 'host'],
    ['CI runs, also without a review', { pull: { ...blocked('review'), ...ci('running') } }, 'ci'],
    ['CI waits for somebody', { pull: ci('waiting') }, 'ci'],
    ['CI has not started', { pull: ci('not-started') }, 'ci'],
    [
      'CI failed and the host allows it',
      { pull: { ...ci('failed'), merge: mergeOf('allowed-without-ci', { ci: 'failed' }) } },
      'ci',
    ],
    ['a review', { pull: { ...blocked('review'), headline: 'review' } }, 'host'],
    ['a draft', { pull: { draft: true, merge: undefined, headline: 'ci-passed' } }, 'ready'],
    ['a draft without a review', { pull: { draft: true, ...blocked('draft', 'review') } }, 'ready'],
    [
      'a draft that the host blocks',
      { pull: { draft: true, ...blocked('draft', 'other') } },
      'host',
    ],
    [
      'a draft, no right in SpecFlow',
      { pull: { draft: true, ...blocked('draft') }, canMarkReady: false },
      'host',
    ],
    ['the host blocks it', { pull: blocked('other') }, 'host'],
    ['a stack', { pull: { merge: mergeOf('stacked'), headline: undefined } }, 'host'],
    ['no right on the host', { pull: { merge: mergeOf('not-permitted') } }, 'host'],
    ['ready', {}, 'merge'],
    ['CI that cannot be read', { pull: { merge: mergeOf('allowed-without-ci') } }, 'merge'],
    ['no right in SpecFlow', { canMerge: false }, undefined],
    ['the queue', { pull: { merge: mergeOf('queued'), headline: 'queued' } }, undefined],
    ['a merge set on the host', { pull: { merge: mergeOf('auto') } }, undefined],
    ['the host still checks', { pull: { merge: mergeOf('checking') } }, undefined],
    ['no word from the host', { pull: null }, undefined],
    ['commits it leaves out, no word from the host', { pull: null, leftOut: 1 }, 'push'],
    ['unknown files', { files: undefined }, undefined],
    ['an unknown remote', { leftOut: undefined }, undefined],
  ])('%s', (_, facts, expected) => {
    expect(step(facts)).toBe(expected);
  });
});
