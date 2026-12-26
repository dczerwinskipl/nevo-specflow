import { describe, expect, it } from 'vitest';

import { pushArguments, pushResultOf } from './push';
import { hookOfTrace, type PrePushHook } from './push-trace';

const input = { commit: 'a'.repeat(40), branch: 'feature/a' };
const ref = `${input.commit}:refs/heads/feature/a`;
const FAILED = "error: failed to push some refs to 'https://example.org/a.git'\n";

describe('pushArguments', () => {
  it('names one commit and the branch of the same name, and no form of force', () => {
    const args = pushArguments('origin', input);

    expect(args).toEqual([
      '-c',
      'remote.origin.mirror=false',
      'push',
      '--porcelain',
      '--no-follow-tags',
      '--recurse-submodules=no',
      'origin',
      ref,
    ]);
    expect(args.join(' ')).not.toMatch(/force|\+|--(?:mirror|delete|prune|all)| -f/u);
  });

  it.each(['', 'HEAD', '+' + input.commit, 'a'.repeat(39)])(
    'refuses %j as the commit: an empty one would delete the branch',
    (commit) => {
      expect(() => pushArguments('origin', { ...input, commit })).toThrow('full commit id');
    },
  );
});

describe('pushResultOf', () => {
  const of = (
    result: { stdout?: string; stderr?: string; timedOut?: boolean },
    hook: PrePushHook = 'none',
  ) =>
    pushResultOf({ exitCode: 1, stdout: '', stderr: '', timedOut: false, ...result }, hook, input);

  it("tells the remote's answers apart", () => {
    const line = (summary: string) => ({
      stdout: `To example.org\n!\t${ref}\t${summary}\nDone\n`,
      stderr: `remote: main is frozen\n${FAILED}`,
    });

    expect(of(line('[rejected] (fetch first)'))).toEqual({ kind: 'non-fast-forward' });
    expect(of(line('[remote rejected] (protected branch hook declined)'), 'passed')).toEqual({
      kind: 'refused',
      by: 'remote',
      detail: 'remote: main is frozen\n[remote rejected] (protected branch hook declined)',
    });
    expect(of({ stderr: 'fatal: Authentication failed for ...' })).toMatchObject({
      kind: 'failed',
      failure: { kind: 'auth' },
    });
  });

  it('names the pre-push hook that failed, with the end of its text', () => {
    const refused = of(
      { stdout: `${'x'.repeat(5000)}\nTest failed\n`, stderr: `Permission denied (x)\n${FAILED}` },
      'failed',
    );

    expect(refused).toMatchObject({ kind: 'refused', by: 'pre-push-hook' });
    const { detail } = refused as { detail: string };
    expect(detail).toHaveLength(1000);
    expect(detail).toMatch(/Test failed\nPermission denied \(x\)$/u);
  });

  it('says whether the hook was still running when the time ran out', () => {
    const late = { timedOut: true, stderr: 'Git did not finish within 300 seconds.' };

    expect(of(late, 'running')).toMatchObject({ failure: { kind: 'timeout' }, inHook: true });
    expect(of(late, 'passed')).not.toHaveProperty('inHook');
  });
});

describe('hookOfTrace', () => {
  const start = '{"event":"start","sid":"1"}';
  const hook =
    '{"event":"child_start","sid":"1","child_id":1,"child_class":"hook","hook_name":"pre-push"}';
  // A Git command run by the hook.
  const nested = '{"event":"child_exit","sid":"1/2","child_id":1,"code":0}';

  it.each([
    ['none', [start]],
    ['running', [start, hook, nested, '{"event":"chi']],
    ['passed', [start, hook, '{"event":"child_exit","sid":"1","child_id":1,"code":0}']],
    ['failed', [start, hook, nested, '{"event":"child_exit","sid":"1","child_id":1,"code":3}']],
  ])('%s', (expected, lines) => {
    expect(hookOfTrace(lines.join('\n'))).toBe(expected);
  });
});
