import { resolve } from 'node:path';

import { validateSpecificationFolders, type SpecificationsReport } from '@nevo/specflow-engine';
import { Command } from 'commander';

import { engineAt } from '../engine-at';

export interface ValidateCommandContext {
  readonly cwd: string;
  readonly stdout: (line: string) => void;
}

/**
 * `nevo-specflow specs validate`: the files of the Specifications, read as the Engine reads them.
 * Exit 1 when it finds an error, like `definitions validate`.
 */
export function createValidateCommand(context: ValidateCommandContext): Command {
  return new Command('validate')
    .description('Validate the files of the Specifications in this checkout, or in the given ones')
    .argument('[checkout...]', 'Checkout folders to validate instead of this one')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Print the result as JSON')
    .action(async (checkouts: string[], options: { projectRoot?: string; json?: boolean }) => {
      const paths =
        checkouts.length > 0
          ? checkouts.map((checkout) => resolve(context.cwd, checkout))
          : [(await engineAt(context.cwd, options.projectRoot)).context.workspace.root];
      const reports: (SpecificationsReport & { readonly path: string })[] = [];
      for (const path of paths) {
        reports.push({ path, ...(await validateSpecificationFolders(path)) });
      }

      if (options.json) {
        context.stdout(JSON.stringify({ reports }));
      } else {
        for (const { path, problems, specifications } of reports) {
          context.stdout(`${path} (${specifications} Specifications)`);
          for (const { severity, source, code, message } of problems) {
            context.stdout(`${severity}: ${source} [${code}] ${message}`);
          }

          if (problems.length === 0) {
            context.stdout('OK');
          }
        }
      }

      if (reports.some(({ hasErrors }) => hasErrors)) {
        throw new Error('The Specifications have errors.');
      }
    });
}
