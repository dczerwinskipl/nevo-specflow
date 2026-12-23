import { describe, expect, it } from 'vitest';

import { GIT_MESSAGE_MAX, gitMessageOf } from './git-message';

describe('gitMessageOf', () => {
  it("keeps Git's own lines and drops what another program printed beside them", () => {
    expect(
      gitMessageOf(
        "warning: LF will be replaced\nfilter: token=abc123\nerror: unable to index file 'src/a.ts'\r\nfatal: updating files failed\n",
        '/work/repo',
      ),
    ).toBe("error: unable to index file 'src/a.ts'\nfatal: updating files failed");
    expect(gitMessageOf('filter: secret\n', '/work/repo')).toBeUndefined();
    expect(gitMessageOf('', '/work/repo')).toBeUndefined();
  });

  it('says that a path is too long, relative to the checkout', () => {
    expect(
      gitMessageOf(
        "fatal: could not open '/work/repo/src/a very/long name.ts' for reading: Filename too long\n",
        '/work/repo',
      ),
    ).toBe("fatal: could not open 'src/a very/long name.ts' for reading: Filename too long");
    expect(
      gitMessageOf(
        'error: open("C:/work/repo/src/long.ts"): Filename too long\n',
        'C:\\work\\repo',
      ),
    ).toBe('error: open("src/long.ts"): Filename too long');
  });

  it('names no folder outside the checkout and no credential of a URL', () => {
    const cleaned = gitMessageOf(
      [
        "fatal: could not open '/home/jane doe/.gitconfig' for reading: Permission denied",
        'error: cannot write C:\\Users\\jane doe\\AppData\\Local\\Temp\\x: No space left on device',
        "error: external filter 'smudge --token=s3cret' failed 1",
        'fatal: unable to access https://jane:s3cret@example.com/x.git/',
      ].join('\n'),
      '/work/repo',
    );

    expect(cleaned).not.toMatch(/jane|doe|s3cret|example/u);
    expect(cleaned).toContain('Permission denied');
    expect(cleaned).toContain('No space left on device');
  });

  it('is bounded', () => {
    expect(gitMessageOf(`fatal: ${'x'.repeat(5000)}`, '/r')).toHaveLength(GIT_MESSAGE_MAX);
    expect(
      gitMessageOf(
        Array.from({ length: 50 }, (_, index) => `error: ${String(index)}`).join('\n'),
        '/r',
      )?.split('\n'),
    ).toHaveLength(3);
  });
});
