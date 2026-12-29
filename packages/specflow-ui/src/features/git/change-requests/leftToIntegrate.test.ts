import type { SpecChangeRequests } from '@nevo/specflow-contracts/specs';
import { describe, expect, it } from 'vitest';
import {
  changeRequest,
  fakeChangeRequestsApi,
  github,
  type ChangeRequestScenario,
} from './changeRequests.stories-support';
import {
  leftToIntegrate,
  type CheckoutOperation,
  type LeftToIntegrate,
} from './useLeftToIntegrate';

/** What the list of pull requests says, by its scenario. */
type Told = ChangeRequestScenario | 'no-host' | 'no-push-right' | 'failed' | 'reading';

async function listOf(told: Told): Promise<SpecChangeRequests | undefined> {
  if (told === 'reading' || told === 'failed') {
    return undefined;
  }

  const scenario = told === 'no-host' ? undefined : told === 'no-push-right' ? 'none' : told;
  const list = await fakeChangeRequestsApi(scenario).list('spec');

  return told === 'no-push-right' && list.status === 'available'
    ? { ...list, can: { push: false, merge: false } }
    : list;
}

const merge = { kind: 'merge' } as const;
const rebase = { kind: 'rebase' } as const;
const said = (left: LeftToIntegrate) =>
  left.kind === 'waits' && left.reason ? `waits: ${left.reason.key}` : left.kind;
const create = (key: string) => `waits: git.changeRequests.create.${key}`;

describe('what finished work still has to integrate', () => {
  it.each<[Told, CheckoutOperation, string]>([
    ['first-available', undefined, 'available'],
    ['next-available', undefined, 'available'],
    ['first-available', 'reading', 'available'],

    // Something comes before a new one.
    ['update-first', undefined, create('update-first.pull-request')],
    ['first-after-pull', undefined, create('pull-first.pull-request')],
    ['agent-working', undefined, create('agent-working.pull-request')],
    ['none', rebase, 'waits: git.operation.rebase'],
    ['merged', merge, 'waits: git.operation.merge'],

    // The update or the pull may be the operation; an agent may be resolving its conflicts.
    ['update-first', merge, 'waits: git.operation.merge'],
    ['first-after-pull', merge, 'waits: git.operation.merge'],
    ['agent-working', merge, create('agent-working.pull-request')],
    ['agent-working', 'reading', create('agent-working.pull-request')],

    // Nothing is left, or nobody can tell.
    ['merged', undefined, 'nothing'],
    ['none', undefined, 'nothing'],
    ['no-host', undefined, 'nothing'],
    ['never-reached', undefined, 'nothing'],
    ['no-push-right', undefined, 'nothing'],
    ['failed', undefined, 'nothing'],

    // An operation, and no new one could be created: it has no reason to say.
    ['no-host', rebase, 'waits'],
    ['never-reached', rebase, 'waits'],
    ['no-push-right', rebase, 'waits'],
    ['failed', rebase, 'waits'],

    // Not known yet.
    ['reading', undefined, 'reading'],
    ['reading', rebase, 'reading'],
    ['none', 'reading', 'reading'],
    ['update-first', 'reading', 'reading'],
  ])('%s, operation %o: %s', async (told, operation, expected) => {
    const left = leftToIntegrate({
      isReading: told === 'reading',
      list: await listOf(told),
      current: told === 'reading' ? 'reading' : undefined,
      operation,
    });

    expect(said(left)).toBe(expected);
  });

  it.each<[Told, CheckoutOperation, string]>([
    ['none', undefined, 'waits'],
    ['merged', undefined, 'waits'],
    ['first-available', undefined, 'available'],
    ['update-first', undefined, create('update-first.pull-request')],
    ['none', rebase, 'waits: git.operation.rebase'],
    // No new read brings one.
    ['no-host', undefined, 'nothing'],
  ])(
    'while it is read again after a change, %s, operation %o: %s',
    async (told, operation, expected) => {
      const list = await listOf(told);

      expect(
        said(
          leftToIntegrate({
            isReading: false,
            isOutdated: true,
            list,
            current: undefined,
            operation,
          }),
        ),
      ).toBe(expected);
    },
  );

  it.each<[string, Parameters<typeof changeRequest>[2], boolean, CheckoutOperation, string]>([
    ['an open one', {}, false, undefined, 'open'],
    ['an open draft', { draft: true }, false, undefined, 'open'],
    ['an open one, whatever the checkout does', {}, false, rebase, 'open'],
    ['a known open one, before the answer', {}, true, 'reading', 'open'],
    ['a merged one', { state: 'merged' }, false, undefined, 'nothing'],
  ])('%s', (_name, state, isReading, operation, expected) => {
    const pullRequest = {
      provider: github,
      changeRequest: changeRequest(82, 'feat: sign in', state),
      integration: 'main',
    };

    expect(
      leftToIntegrate({ isReading, list: undefined, current: pullRequest, operation }).kind,
    ).toBe(expected);
  });
});
