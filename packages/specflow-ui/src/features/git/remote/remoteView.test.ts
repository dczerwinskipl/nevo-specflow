import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../i18n';
import { translateMessage, type Message } from '../../../i18n/message';
import { AGENT_TURN, remoteBranchOf, remoteOf } from './remote.stories-support';
import { fetchFailure, localIntegration, remoteRow, type RemoteState } from './remoteView';

const t = createSpecFlowI18n('en').getFixedT('en');
const say = (text: string | Message) => translateMessage(t, text).replaceAll('\u00a0', ' ');
const blocker = (kind: RemoteState['blockers'][number]['kind'], branch?: string) => ({
  ...AGENT_TURN,
  kind,
  ...(branch ? { branch } : {}),
});
const outgoing = (code: number, records: number) => ({
  branch: remoteBranchOf('to-push', { outgoing: { code, records } }),
});
const viewer = { can: { fetch: false, push: false, pull: false, pullIntegration: false } };

describe('remoteRow', () => {
  it.each<[string, RemoteState, readonly [string, string?, string?] | undefined]>([
    ['in sync', remoteOf('in-sync'), ['In sync with origin']],
    ['to push', remoteOf('to-push'), ['3 with code, 2 with SpecFlow files', 'push']],
    ['only code', remoteOf('to-push', outgoing(1, 0)), ['1 with code', 'push']],
    ['only records', remoteOf('to-push', outgoing(0, 4)), ['4 with SpecFlow files', 'push']],
    [
      'moved to commits origin has',
      remoteOf('to-push', outgoing(0, 0)),
      ['The branch on origin is behind.', 'push'],
    ],
    ['first push', remoteOf('unpublished'), ['3 with code, 2 with SpecFlow files', 'publish']],
    [
      'nothing for a first push',
      remoteOf('unpublished', {
        branch: remoteBranchOf('unpublished', { outgoing: { code: 0, records: 0 } }),
      }),
      undefined,
    ],
    ['to pull', remoteOf('to-pull'), ['2 new commits on origin', 'pull']],
    ['diverged', remoteOf('diverged'), undefined],
    ['detached', remoteOf('to-push', { branch: undefined }), undefined],
    [
      'on main',
      remoteOf('to-push', { blockers: [blocker('on-integration-branch', 'main')] }),
      undefined,
    ],
    [
      'agent working',
      remoteOf('to-push', { blockers: [AGENT_TURN] }),
      ['3 with code, 2 with SpecFlow files', undefined, 'Push when the agent has finished.'],
    ],
    [
      'agent working before a pull',
      remoteOf('to-pull', { blockers: [blocker('branch-protected', 'x'), AGENT_TURN] }),
      ['2 new commits on origin', undefined, 'Pull when the agent has finished.'],
    ],
    [
      'protected, which stops only a push',
      remoteOf('to-pull', { blockers: [blocker('branch-protected', 'x')] }),
      ['2 new commits on origin', 'pull'],
    ],
    ['viewer', remoteOf('to-push', viewer), ['3 with code, 2 with SpecFlow files']],
  ])('%s', (_name, state, expected) => {
    const row = remoteRow(state);
    const said = row && [say(row.text), row.action, row.reason && say(row.reason)];

    expect(said).toEqual(expected && [expected[0], expected[1], expected[2]]);
  });
});

describe('the lines under the comparison', () => {
  const local = (ahead: number, behind: number, overrides: Partial<RemoteState> = {}) =>
    localIntegration(
      remoteOf('in-sync', {
        ...overrides,
        integration: { branch: 'main', ref: 'origin/main', local: { ahead, behind } },
      }),
    );

  it('offers a pull of a local main that is only behind', () => {
    expect(local(0, 0)).toBeUndefined();
    expect(local(0, 2)).toMatchObject({ branch: 'main', canPull: true });
    // No right, or a branch the Specification is pinned to: the line stays, without Pull.
    expect(local(0, 2, viewer)).toMatchObject({ canPull: false });
    expect(say(local(0, 2)!.text)).toBe('Local main: 2 commits behind');
    expect(local(1, 2)).toMatchObject({ canPull: false });
    expect(translateMessage(t, local(1, 2)!.text)).toBe(
      'Local main has commits that are not on origin.',
    );
  });

  it('names a failed fetch by its cause', () => {
    const failed = (kind: 'unreachable' | 'auth') =>
      translateMessage(
        t,
        fetchFailure(remoteOf('in-sync', { fetch: { failure: { kind } } }))!.text,
      );

    expect(fetchFailure(remoteOf('in-sync'))).toBeUndefined();
    expect(failed('unreachable')).toBe('Cannot reach origin.');
    expect(failed('auth')).toBe('Git has no access to origin. Sign in and fetch again.');
  });
});
