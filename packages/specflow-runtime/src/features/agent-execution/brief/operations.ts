import {
  AGENT_COMMAND_USAGE,
  AGENT_COMMANDS,
  AGENT_NOTE_COMMANDS,
  AGENT_SCRATCH_DIRECTORY,
  type AgentFormContext,
} from '@nevo/specflow-contracts/runtime';
import type { AgentWriteOperation, AgentWriteScope } from '@nevo/specflow-engine';

import type { WebOffer } from '../../sessions/web-access/offer';

/**
 * The operations sections of the agent brief (D13): the names allowed in this Turn
 * (`operations-allowed`) and their full syntax (`operations-syntax`). Its forms come from the one
 * command table the CLI routing also reads (`AGENT_COMMANDS`), and a write is listed only when the
 * broker scope admits its operation, so the brief never names a command that is refused. An
 * operation added to the scope (the attempt scope's Task drafts and finish proposal) without a
 * table entry throws here, which the operations test catches.
 */
export interface BriefOperation {
  readonly path: string;
  readonly form: string;
  readonly purpose: string;
  /**
   * The options the form names, each with its meaning as the real program declares it
   * (`AGENT_COMMAND_USAGE`, generated from the CLI), so the agent needs no `--help`.
   */
  readonly options: readonly { readonly flags: string; readonly description: string }[];
}

const executable = 'nevo-specflow';

function operationOf(path: string, context: AgentFormContext): BriefOperation | undefined {
  const entry = AGENT_COMMANDS[path];
  if (!entry?.form) {
    return undefined;
  }

  const form = entry.form(context);
  const named = new Set(form.match(/--[a-z][a-z-]*/g));
  const options = (AGENT_COMMAND_USAGE[path]?.options ?? [])
    .filter((option) => named.has(option.long) && option.description !== '')
    .map((option) => ({ flags: option.flags, description: option.description }));

  return { path, form: `${executable} ${form}`, purpose: entry.purpose ?? '', options };
}

/** The attempt's exact `workflow finish` command line (the context names its step and attempt). */
export function finishCommand(context: AgentFormContext): string {
  const form = AGENT_COMMANDS['workflow finish']?.form;
  if (!form) {
    throw new Error('The agent command table has no form for workflow finish.');
  }

  return `${executable} ${form(context)}`;
}

/**
 * The writes the scope admits with their exact CLI forms, in the scope's order. A brokered read the
 * scope admits (`workflow previous`) is not a write: the section that needs it names it.
 */
export function writeOperations(
  scope: AgentWriteScope,
  context: AgentFormContext,
): readonly BriefOperation[] {
  return scope.operations.flatMap((operation: AgentWriteOperation) => {
    const path = Object.keys(AGENT_COMMANDS).find(
      (key) => AGENT_COMMANDS[key]?.operation === operation,
    );
    if (path !== undefined && AGENT_COMMANDS[path]?.placement === 'brokered-read') {
      return [];
    }

    const entry = path === undefined ? undefined : operationOf(path, context);
    if (!entry) {
      throw new Error(`The agent command table has no form for the operation ${operation}.`);
    }

    return [entry];
  });
}

/** The exact command line of a table entry (`workflow previous`), for a section that names it. */
export function commandLine(path: string, context: AgentFormContext): string {
  const form = AGENT_COMMANDS[path]?.form;
  if (!form) {
    throw new Error(`The agent command table has no form for ${path}.`);
  }

  return `${executable} ${form(context)}`;
}

/** Every read the brief shows: the table's local reads that carry a form. */
export function readOperations(context: AgentFormContext): readonly BriefOperation[] {
  return Object.entries(AGENT_COMMANDS)
    .filter(([, entry]) => entry.placement === 'read')
    .flatMap(([path]) => operationOf(path, context) ?? []);
}

/**
 * The agent note commands this Turn may run, in the table's order: the reads, and each change only
 * when the scope admits its operation (`notes-handling`).
 */
export function noteOperations(
  scope: AgentWriteScope,
  context: AgentFormContext,
): readonly BriefOperation[] {
  return AGENT_NOTE_COMMANDS.flatMap((path) => {
    const operation = AGENT_COMMANDS[path]?.operation;
    if (operation !== undefined && !scope.operations.includes(operation)) {
      return [];
    }

    return operationOf(path, context) ?? [];
  });
}

/**
 * The operations allowed in this Turn by name only: the writes the scope admits, then the reads. A
 * short section, so a change of the scope is always visible even where the full syntax is not.
 */
export function renderAllowedOperations(
  scope: AgentWriteScope,
  context: AgentFormContext,
): string[] {
  const names = (operations: readonly BriefOperation[]) =>
    operations.map((operation) => `\`${operation.path}\``).join(', ');

  return [
    '## Operations you may call in this Turn',
    `Writes (${scope.taskId !== undefined ? `Task ${scope.taskId} of ` : ''}Specification ${scope.specId}): ${names(writeOperations(scope, context))}.`,
    `Reads: ${names(readOperations(context))}.`,
    'Other product CLI commands are refused. Each form follows under "Operation syntax".',
  ];
}

/**
 * The full syntax of the allowed operations: how they run, what runs without the owner, then each
 * write of the scope and each read with its form and options. It names no attempt number.
 */
export function renderOperationSyntax(
  scope: AgentWriteScope,
  context: AgentFormContext,
  web?: WebOffer,
): string[] {
  const line = (operation: BriefOperation) =>
    [
      `- \`${operation.form}\` - ${operation.purpose}`,
      ...operation.options.map((option) => `  - \`${option.flags}\`: ${option.description}`),
    ].join('\n');

  return [
    '## Operation syntax',
    'Run them with the product CLI. Add `--json` for machine output.',
    '',
    ...renderApprovals(web),
    '',
    scope.attempt !== undefined
      ? 'Writes (your exact `workflow finish` command is under "Finishing this step"):'
      : 'Writes:',
    ...writeOperations(scope, context).map(line),
    '',
    'Reads:',
    ...readOperations(context).map(line),
  ];
}

/**
 * What runs without the owner (ADR 0026, D20), so the agent reads and writes with the tools that do
 * not ask, and issues product CLI calls in the form the host approves (`judgeAgentCliCommand`).
 * Any other command is the provider's work mode's decision (D20, owner decision of 2026-11-26). `web`:
 * what the Turn has of the web; without it neither the web nor photographs are mentioned.
 */
export function renderApprovals(web?: WebOffer): string[] {
  return [
    'What runs without asking the owner:',
    `- Read, Grep and Glob, and Write and Edit inside this worktree. Read and search code and documents with them, and write files (document texts, findings, Task lists, feedback) with them under \`${AGENT_SCRATCH_DIRECTORY}/\`, not with \`cat\`, \`grep\`, \`sed\`, here-documents or scripts in the shell.`,
    `- A shell command made only of the calls listed here: one or more \`nevo-specflow\` calls joined by \`&&\`, \`;\` or new lines, optionally after \`cd <absolute path of this worktree>\`. It has to run in the root folder of this worktree. Write ids and values literally, quoted when they contain spaces or symbols. No variables (\`S=...; $S\`), \`$(...)\`, backticks, globs, \`~\` or pipes into other commands such as \`head\`. A relative file path (\`--content-file\`, \`--feedback-file\`, \`--findings-file\`, \`--tasks-file\`, \`--reason-file\`, a redirection) needs that leading absolute \`cd\`; files you pass must be inside this worktree, and output may be redirected only into \`${AGENT_SCRATCH_DIRECTORY}/\`.`,
    ...(web === 'search-and-pages'
      ? [
          '- Searching the web and reading public web pages, with the web tools you have, and getting photographs with `fetch_image`.',
        ]
      : []),
    ...(web === 'search'
      ? [
          '- Searching the web, with the search tool you have, and getting photographs with `fetch_image`. You cannot open web pages.',
        ]
      : []),
    "- Any other shell command is decided by your work mode's own permission check: in Auto it may run without asking, in other modes it may wait until the owner approves it.",
  ];
}
