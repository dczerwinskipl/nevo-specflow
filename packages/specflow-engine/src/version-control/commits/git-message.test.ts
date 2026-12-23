import { describe, expect, it } from 'vitest';

import { GIT_MESSAGE_HIDDEN, GIT_MESSAGE_MAX, gitMessageOf as messageOf } from './git-message';

const ROOT = '/work/repo';
const LONG = `${'d/'.repeat(5000)}a.ts`;
/** The files the failed command was given. */
const PATHS = ['src/a.ts', "src/it's.ts", 'src/a very/long name.ts', 'src/long.ts', LONG];

const gitMessageOf = (stderr: string, root: string) => messageOf(stderr, root, PATHS);

describe('gitMessageOf', () => {
  it("keeps Git's own lines and drops what another program printed beside them", () => {
    expect(
      gitMessageOf(
        "warning: LF will be replaced\nfilter: token=abc123\nerror: unable to index file 'src/a.ts'\r\nfatal: updating files failed\n",
        ROOT,
      ),
    ).toBe("error: unable to index file 'src/a.ts'\nfatal: updating files failed");
    expect(gitMessageOf('filter: secret\n', ROOT)).toBeUndefined();
    expect(gitMessageOf('', ROOT)).toBeUndefined();
  });

  it('says that a path is too long, relative to the checkout', () => {
    expect(
      gitMessageOf(
        "fatal: could not open '/work/repo/src/a very/long name.ts' for reading: Filename too long\n",
        ROOT,
      ),
    ).toBe("fatal: could not open 'src/a very/long name.ts' for reading: Filename too long");
    expect(
      gitMessageOf(
        'error: open("C:/work/repo/src/long.ts"): Filename too long\n',
        'C:\\work\\repo',
      ),
    ).toBe("error: could not open 'src/long.ts': Filename too long");
  });

  it.each([
    [
      "fatal: Unable to create '/work/repo/.git/index.lock': File exists.",
      ".git/index.lock': File exists",
    ],
    ['error: unable to create temporary file: No space left on device', 'No space left on device'],
    [
      'error: insufficient permission for adding an object to repository database .git/objects',
      'insufficient permission',
    ],
    ["fatal: src/it's.ts: clean filter 'broken' failed", "'src/it's.ts': clean filter failed"],
    ['fatal: LF would be replaced by CRLF in src/a.ts', "replaced by CRLF in 'src/a.ts'"],
    ["fatal: cannot lock ref 'HEAD': is at 1 but expected 2", 'cannot lock a ref'],
    ["fatal: some new form about '/home/jane/x': Permission denied", 'Permission denied'],
  ])('keeps the useful part of %s', (line, useful) => {
    expect(gitMessageOf(line, ROOT)).toContain(useful);
  });

  // Git prints configured commands, remotes, identities and paths: none may reach a record.
  it.each([
    "error: external filter 'smudge --token=s3cret' failed 1",
    "error: external filter 'smudge --token='s3cret'' failed",
    "error: initialization for subprocess 'lfs --token=s3cret' failed",
    "error: cannot fork to run subprocess 'lfs --token s3cret'",
    'error: cannot run lfs --token=s3cret: No such file or directory',
    "fatal: cannot exec 'lfs s3cret': Permission denied",
    'fatal: unable to access https://jane:s3cret@example.com/x.git/',
    'fatal: could not read from git@example.com:jane/s3cret.git',
    "fatal: unable to auto-detect email address (got 'jane@s3cret.(none)')",
    'fatal: empty ident name (for <jane@example.com>) not allowed',
    "fatal: could not open '/home/o'jane/s3cret/.gitconfig' for reading: Permission denied",
    "fatal: could not open '../jane/s3cret.txt' for reading: Permission denied",
    "fatal: could not open 'src/../../jane/s3cret.txt' for reading: Permission denied",
    "fatal: could not open '~/jane/s3cret' for reading: Permission denied",
    "error: unable to index file '\\\\host\\jane\\s3cret'",
    "error: unable to index file 'mail/jane@example.com'",
    'error: cannot write C:\\Users\\jane doe\\s3cret: No space left on device',
    'fatal: src/a.ts: s3cret',
    // Text in the place of a path or a name, which no commit was given.
    "error: unable to index file 's3cret-token-123'",
    "fatal: could not open 'src/s3cret.ts' for reading: Permission denied",
    "fatal: pathspec 's3cret' did not match any file(s) known to git",
    "fatal: invalid path 's3cret'",
    "fatal: src/a.ts: clean filter 's3cret-token' failed",
    'fatal: LF would be replaced by CRLF in s3cret',
    'fatal: anything else jane --password s3cret',
  ])('repeats no command, remote, identity or outside path: %s', (line) => {
    const cleaned = gitMessageOf(line, ROOT);

    expect(cleaned).toBeTruthy();
    expect(cleaned).not.toMatch(/jane|doe|s3cret|example/u);
  });

  it('says that it hides a message it does not know, only when it knows no other line', () => {
    expect(gitMessageOf('fatal: something --token=s3cret', ROOT)).toBe(GIT_MESSAGE_HIDDEN);
    expect(
      gitMessageOf('error: something --token=s3cret\nfatal: updating files failed', ROOT),
    ).toBe('fatal: updating files failed');
  });

  it('is bounded, and keeps the reason of a very long path', () => {
    const long = gitMessageOf(`error: open("${LONG}"): Filename too long`, ROOT);
    expect(long).toMatch(/a\.ts': Filename too long$/u);
    expect(long!.length).toBeLessThanOrEqual(GIT_MESSAGE_MAX);

    const files = Array.from({ length: 50 }, (_, index) => `${'d'.repeat(300)}${String(index)}`);
    const many = files.map((file) => `error: unable to index file '${file}'`).join('\n');
    expect(messageOf(many, ROOT, files)!.length).toBeLessThanOrEqual(GIT_MESSAGE_MAX);
    expect(messageOf(many, ROOT, files)!.split('\n').length).toBeLessThanOrEqual(3);
  });
});
