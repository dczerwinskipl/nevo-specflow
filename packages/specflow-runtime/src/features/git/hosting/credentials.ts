import { execFile } from 'node:child_process';
import { dirname } from 'node:path';

import type { GitHostingSettings } from '@nevo/specflow-engine';

import type { RuntimeEnvironment } from '../../../config/local-environment';
import type { HostingProgram } from './port';

/** Runs a program and gives what it printed, or `undefined` when it failed for any reason. */
export type ProgramRunner = (
  command: string,
  args: readonly string[],
  environment: RuntimeEnvironment,
) => Promise<string | undefined>;

/** Where the token of a host comes from; `token` absent: the user has to sign in or set it. */
export type HostingCredential = (
  { readonly kind: 'variable'; readonly variable: string } | { readonly kind: 'program' }
) & { readonly token?: string };

const PROGRAM_TIMEOUT_MS = 10_000;
/** What can be a header value: a token with any other character is not one. */
const TOKEN = /^[\x21-\x7e]{1,4096}$/u;

/**
 * The token for `host`: the variable configured for exactly this host, else the login of the
 * provider's own program. A configured variable that is not set is not replaced by the login: the
 * user chose a token with other rights.
 *
 * `environment` finds the configured variable, also in `.nevo/local/.env`. The program gets the
 * environment of this process, without the file. The token is read for every request to the host and kept nowhere, so a new login counts at once.
 */
export async function readHostingCredential(
  host: string,
  { tokenEnv = {} }: GitHostingSettings,
  program: HostingProgram,
  environment: RuntimeEnvironment,
  run: ProgramRunner = runProgram,
): Promise<HostingCredential> {
  if (Object.hasOwn(tokenEnv, host)) {
    const variable = tokenEnv[host]!;

    return { kind: 'variable', variable, ...valid(environment[variable]) };
  }

  const withheld = new Set([...program.tokenVariables, ...Object.values(tokenEnv)]);
  const printed = await run(
    program.command,
    program.tokenArguments(host),
    // Names of variables are not case-sensitive on Windows.
    Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !withheld.has(name.toUpperCase())),
    ),
  );

  return { kind: 'program', ...valid(printed) };
}

function valid(value: string | undefined): { readonly token?: string } {
  const token = value?.trim() ?? '';

  return TOKEN.test(token) ? { token } : {};
}

/**
 * Without a shell, a prompt or the project's folder: Windows looks for a program in the working
 * directory first, and nothing of a repository may be run here. Its error text is dropped.
 */
const runProgram: ProgramRunner = (command, args, environment) =>
  new Promise((resolve) => {
    const child = execFile(
      command,
      [...args],
      {
        cwd: dirname(process.execPath),
        env: environment,
        timeout: PROGRAM_TIMEOUT_MS,
        maxBuffer: 64 * 1024,
        windowsHide: true,
        shell: false,
      },
      (error, stdout) => resolve(error ? undefined : stdout),
    );
    child.stdin?.on('error', () => undefined).end();
  });
