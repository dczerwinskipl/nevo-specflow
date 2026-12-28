import { lstat } from 'node:fs/promises';
import { win32 } from 'node:path';

import { parseAgentShellCommand } from '@nevo/specflow-contracts/documents';

const POWERSHELL = ['pwsh.exe', 'powershell.exe'];

const fold = (path: string) => win32.resolve(path).toLowerCase();
const directories = (pathValue: string) =>
  pathValue.split(';').filter((entry) => win32.isAbsolute(entry));

/**
 * The script of a Codex command approval that PowerShell runs, or `undefined` when another shell
 * runs it or the request does not say so clearly. Codex writes the whole argument vector, quoted for
 * a POSIX shell, into `command`: `"C:\\…\\powershell.exe" -NoProfile -Command 'nevo-specflow …'`. The
 * agent can name another shell in its tool call, so every request is read for itself.
 *
 * - The shell must lie in a directory of the Turn's `PATH`, which `productCliTrust` checks to be
 *   outside the workspace: a `pwsh.exe` the agent wrote is not the system's.
 * - `-NoProfile` is required. A profile may put a folder of the workspace on `PATH`, which nothing
 *   checks after the start. `codexArguments` has Codex start every shell without one.
 */
export function powershellScript(command: string, pathValue: string): string | undefined {
  const parsed = parseAgentShellCommand(command);
  if (parsed.kind === 'refused' || parsed.commands.length !== 1) {
    return undefined;
  }

  const { argv, redirections } = parsed.commands[0]!;
  const [executable, profile, option, script, ...rest] = argv;
  if (
    redirections.length > 0 ||
    rest.length > 0 ||
    executable === undefined ||
    script === undefined ||
    profile !== '-NoProfile' ||
    option !== '-Command' ||
    !win32.isAbsolute(executable) ||
    !POWERSHELL.includes(win32.basename(executable).toLowerCase())
  ) {
    return undefined;
  }

  const directory = fold(win32.dirname(executable));

  return directories(pathValue).some((entry) => fold(entry) === directory) ? script : undefined;
}

/** Whether `PATH` has a PowerShell, so that Codex can run a command {@link powershellScript} reads. */
export async function hasPowershell(pathValue: string): Promise<boolean> {
  for (const directory of directories(pathValue)) {
    for (const name of POWERSHELL) {
      const found = await lstat(win32.join(directory, name)).then(
        () => true,
        () => false,
      );
      if (found) {
        return true;
      }
    }
  }

  return false;
}

/**
 * What the agent is told in each Turn whose product commands SpecFlow approves. Per Turn, not in the
 * thread's instructions: the work mode of a Session can change, and `unrestricted` has no sandbox to leave.
 */
export const productCommandNote = [
  'The commands of SpecFlow (`nevo-specflow …`) cannot reach it from the sandbox. Run every one of them with `sandbox_permissions: "require_escalated"` from the first try, in the default shell (PowerShell). SpecFlow allows such a call at once, without asking anyone, when:',
  '- the command line has only `nevo-specflow` calls, joined by `;` or new lines (not `&&`). Do everything else, such as writing files, in the sandbox in a call before it;',
  '- it runs in the root folder of the worktree, where your commands start by default: no other `workdir` and no `cd` to a subfolder;',
  '- a value with spaces or symbols is in single quotes and has no quote character, typographic dash, `%` or `\\` at its end. Put other and longer texts into a file and pass the file (`--content-file`, `--feedback-file`; not `--stdin`).',
  'SpecFlow refuses any other command outside the sandbox. A refusal ("rejected by user") means that the command line breaks these rules, not that the owner said no: correct it and run it again.',
].join('\n');
