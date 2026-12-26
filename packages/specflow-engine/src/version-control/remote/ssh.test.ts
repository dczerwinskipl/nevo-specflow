import { describe, expect, it } from 'vitest';

import { sshEnvironment } from './ssh';

const WINDOWS_SSH = 'C:/Windows/System32/OpenSSH/ssh.exe';

describe('sshEnvironment', () => {
  it.each([
    ['ssh by default', {}, {}, 'ssh -o BatchMode=yes'],
    [
      'the configured command',
      {},
      { command: `${WINDOWS_SSH} -i key` },
      `${WINDOWS_SSH} -i key -o BatchMode=yes`,
    ],
    [
      'the command of the environment before the configured one',
      { GIT_SSH_COMMAND: '"C:/Program Files/Git/usr/bin/ssh.exe" -v' },
      { command: 'plink' },
      '"C:/Program Files/Git/usr/bin/ssh.exe" -v -o BatchMode=yes',
    ],
    [
      'the program of GIT_SSH, which may hold a space',
      { GIT_SSH: 'C:\\Open SSH\\ssh.exe' },
      {},
      '"C:\\Open SSH\\ssh.exe" -o BatchMode=yes',
    ],
    [
      'a wrapper the user says is OpenSSH',
      {},
      { command: 'my-ssh', variant: 'ssh' },
      'my-ssh -o BatchMode=yes',
    ],
  ])('never lets OpenSSH ask: %s', (_name, user, configured, command) => {
    expect(sshEnvironment(user, configured)).toMatchObject({ GIT_SSH_COMMAND: command });
  });

  it.each([
    ['plink in GIT_SSH', { GIT_SSH: 'C:\\PuTTY\\plink.exe' }, {}],
    ['plink in GIT_SSH_COMMAND', { GIT_SSH_COMMAND: 'plink -batch' }, {}],
    ['a declared variant', { GIT_SSH: 'ssh', GIT_SSH_VARIANT: 'plink' }, {}],
    ['a configured plink', {}, { command: 'C:/PuTTY/plink.exe' }],
  ])('runs another program as the user set it: %s', (_name, user, configured) => {
    expect(sshEnvironment(user, configured)).toEqual(user);
  });
});
