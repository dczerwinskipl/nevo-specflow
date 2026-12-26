import { executeGit } from '../../git/process';
import type { GitProcessInput } from '../../git/process-shared';

type SshEnvironment = Pick<
  NonNullable<GitProcessInput['env']>,
  'GIT_SSH' | 'GIT_SSH_COMMAND' | 'GIT_SSH_VARIANT'
>;

/** The user's choice of the SSH program in the Git configuration. */
export interface SshConfiguration {
  /** `core.sshCommand`. */
  readonly command?: string;
  /** `ssh.variant`. */
  readonly variant?: string;
}

/**
 * The SSH variables of a network command: the program the user's own Git runs (in Git's order:
 * `GIT_SSH_COMMAND`, `core.sshCommand`, `GIT_SSH`, `ssh`), with `BatchMode` when it is OpenSSH.
 * Without it Windows' own OpenSSH waits for an answer on a console nobody sees. Another program
 * (plink, a wrapper) may not know the option, so it runs as it is.
 */
export function sshEnvironment(user: SshEnvironment, configured: SshConfiguration): SshEnvironment {
  const { GIT_SSH: program, GIT_SSH_COMMAND: fromEnvironment, GIT_SSH_VARIANT } = user;
  const command =
    fromEnvironment ?? configured.command ?? (program === undefined ? 'ssh' : `"${program}"`);

  return {
    ...(program !== undefined ? { GIT_SSH: program } : {}),
    ...(GIT_SSH_VARIANT !== undefined ? { GIT_SSH_VARIANT } : {}),
    ...(isOpenSsh(command, GIT_SSH_VARIANT ?? configured.variant)
      ? { GIT_SSH_COMMAND: `${command} -o BatchMode=yes` }
      : fromEnvironment !== undefined
        ? { GIT_SSH_COMMAND: fromEnvironment }
        : {}),
  };
}

function isOpenSsh(command: string, variant: string | undefined): boolean {
  if (variant !== undefined && variant !== 'auto') {
    return variant === 'ssh';
  }

  const [, quoted, plain] = /^\s*(?:["']([^"']+)["']|(\S+))/u.exec(command) ?? [];

  return /(?:^|[\\/])ssh(?:\.exe)?$/iu.test(quoted ?? plain ?? '');
}

/** {@link sshEnvironment} of this process's user for the repository at `root`. */
export async function readSshEnvironment(root: string): Promise<SshEnvironment> {
  const { GIT_SSH, GIT_SSH_COMMAND, GIT_SSH_VARIANT } = process.env;

  return sshEnvironment(
    {
      ...(GIT_SSH ? { GIT_SSH } : {}),
      ...(GIT_SSH_COMMAND ? { GIT_SSH_COMMAND } : {}),
      ...(GIT_SSH_VARIANT ? { GIT_SSH_VARIANT } : {}),
    },
    await readSshConfiguration(root),
  );
}

async function readSshConfiguration(root: string): Promise<SshConfiguration> {
  const pattern = '^(core\\.sshcommand|ssh\\.variant)$';
  // Ends with 1 and prints nothing when neither is set. The last value of a key wins.
  const { stdout } = await executeGit(root, ['config', '-z', '--get-regexp', pattern]);
  const values = new Map(
    stdout
      .split('\0')
      .filter(Boolean)
      .map((entry): [string, string] => {
        const end = entry.indexOf('\n');

        return [entry.slice(0, end), entry.slice(end + 1)];
      }),
  );
  const command = values.get('core.sshcommand');
  const variant = values.get('ssh.variant');

  return { ...(command ? { command } : {}), ...(variant ? { variant } : {}) };
}
