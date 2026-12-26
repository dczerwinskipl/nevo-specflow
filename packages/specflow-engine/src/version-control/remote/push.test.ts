import { describe, expect, it } from 'vitest';

import { pushArguments, pushResultOf } from './push';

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
  const of = (result: Partial<Parameters<typeof pushResultOf>[0]>) =>
    pushResultOf({ exitCode: 1, stdout: '', stderr: '', timedOut: false, ...result }, input);

  it("tells the remote's answers apart", () => {
    const line = (summary: string) => ({
      stdout: `To example.org\n!\t${ref}\t${summary}\nDone\n`,
      stderr: `remote: main is frozen\n${FAILED}`,
    });

    expect(of(line('[rejected] (fetch first)'))).toEqual({ kind: 'non-fast-forward' });
    expect(of(line('[remote rejected] (protected branch hook declined)'))).toEqual({
      kind: 'refused',
      by: 'remote',
      detail: 'remote: main is frozen\n[remote rejected] (protected branch hook declined)',
    });
  });

  it('reads a refusal without an answer of the remote as the pre-push hook', () => {
    const refused = of({
      stdout: `${'x'.repeat(5000)}\nTest failed\n`,
      stderr: `Permission denied (x)\n${FAILED}`,
    });

    expect(refused).toMatchObject({ kind: 'refused', by: 'pre-push-hook' });
    const { detail } = refused as { detail: string };
    expect(detail).toHaveLength(1000);
    expect(detail).toMatch(/Test failed\nPermission denied \(x\)$/u);
  });

  it.each([
    ['auth', { exitCode: 128, stderr: 'fatal: Authentication failed for ...' }],
    ['timeout', { exitCode: 1, timedOut: true }],
  ])('reports %s as a failure', (kind, result) => {
    expect(of(result)).toMatchObject({ kind: 'failed', failure: { kind } });
  });
});
