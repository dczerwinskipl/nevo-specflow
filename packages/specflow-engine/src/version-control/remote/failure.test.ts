import { describe, expect, it } from 'vitest';

import { REMOTE_DETAIL_MAX, remoteDetailOf, remoteFailureOf } from './failure';

const result = (stderr: string, timedOut = false) => ({
  exitCode: 128,
  stdout: '',
  stderr,
  timedOut,
});

describe('remoteFailureOf', () => {
  it.each([
    [
      'auth',
      "fatal: could not read Username for 'https://github.com': terminal prompts disabled\n",
    ],
    [
      'auth',
      "remote: Invalid username or token.\nfatal: Authentication failed for 'https://github.com/o/r/'\n",
    ],
    [
      'auth',
      "fatal: unable to access 'https://github.com/o/r/': The requested URL returned error: 403\n",
    ],
    [
      'auth',
      'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.\n',
    ],
    ['auth', 'Host key verification failed.\nfatal: Could not read from remote repository.\n'],
    [
      'unreachable',
      "fatal: unable to access 'https://github.com/o/r/': Could not resolve host: github.com\n",
    ],
    [
      'unreachable',
      "fatal: unable to access 'http://127.0.0.1:1/r/': Failed to connect to 127.0.0.1 port 1 after 0 ms: Couldn't connect to server\n",
    ],
    [
      'unreachable',
      'ssh: connect to host github.com port 22: Connection timed out\nfatal: Could not read from remote repository.\n',
    ],
    ['other', "fatal: repository 'https://github.com/o/r/' not found\n"],
    ['other', "error: cannot open '.git/objects/pack/x': Permission denied\n"],
  ])('reads %s from: %s', (kind, stderr) => {
    expect(remoteFailureOf(result(stderr))).toEqual({ kind, detail: stderr.trim() });
  });

  it('is a timeout whatever Git printed before it was ended', () => {
    expect(remoteFailureOf(result('Connection reset by peer', true)).kind).toBe('timeout');
  });
});

describe('remoteDetailOf', () => {
  it.each([
    ["'https://user:secret@host/r'", "'https://host/r'"],
    ["'https://token@host/r' and 'https://a:b@other/r'", "'https://host/r' and 'https://other/r'"],
    ["'https://user:se/cr@et@host/r'", "'https://host/r'"],
  ])('removes the credentials of %s', (stderr, shown) => {
    expect(remoteDetailOf(stderr)).toBe(shown);
  });

  it('keeps the end of a long output, without control characters', () => {
    const detail = remoteDetailOf(`${'x'.repeat(5000)}\r\n\u001b[31mfatal: last\n`);

    expect(detail).toHaveLength(REMOTE_DETAIL_MAX);
    expect(detail.endsWith('\n [31mfatal: last')).toBe(true);
  });
});
