// Lightweight repository entry for `pnpm agents:build` and `pnpm agents:check` so quality checks
// do not need to bundle Runtime or UI.
import process from 'node:process';

import { Command, CommanderError } from 'commander';

import { commanderExitCode, ReportedFailure } from '../exit-code';
import { createAgentsCommand } from './command';

const program = new Command('nevo-specflow')
  .configureOutput({
    writeOut: (s) => process.stdout.write(s),
    writeErr: (s) => process.stderr.write(s),
  })
  .showHelpAfterError();

const agents = createAgentsCommand({
  cwd: process.cwd(),
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
});

for (const sub of agents.commands) {
  program.addCommand(sub);
}

try {
  await program.parseAsync(process.argv);
} catch (error) {
  if (error instanceof CommanderError) {
    process.exitCode = commanderExitCode(error);
  } else if (error instanceof ReportedFailure) {
    process.exitCode = error.exitCode;
  } else {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
