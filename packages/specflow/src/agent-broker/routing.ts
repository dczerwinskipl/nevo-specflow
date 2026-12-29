import type { Command } from 'commander';

import {
  AGENT_BROKERED_COMMANDS,
  AGENT_BROKERED_READ_COMMANDS,
  AGENT_READ_COMMANDS,
} from '@nevo/specflow-runtime';

import { commitLine } from '../documents/present';
import { ReportedFailure } from '../exit-code';
import {
  AgentBrokerClientError,
  stableRequestId,
  type AgentBrokerTransport,
  type AgentRoute,
  type BrokerOperation,
} from './client';
import {
  TASK_DECISIONS_IN_FINISH,
  mayChangeFiles,
  mayProposeTaskDecisions,
  turnScope,
} from './turn-scope';

/**
 * Where a command runs inside an agent Turn (D11 point 2). The single routing seam of the CLI: every
 * command not listed here is a write the broker protocol does not know and is refused, so a new
 * command is closed to an agent until someone decides otherwise here.
 *
 * The table itself lives in the contracts (`AGENT_COMMANDS`), shared with the agent brief.
 *
 * - `read`: stays local (it opens the Engine for reading only, or no Engine at all).
 * - `brokered`: the write is sent to the Runtime's broker; the Engine is never opened for writing.
 * - `brokered-read`: a read only the Runtime can serve (`workflow previous`, the Session store), sent
 *   to the broker like a write; outside an agent Turn the command itself refuses it.
 */
export const READS: ReadonlySet<string> = AGENT_READ_COMMANDS;

export const BROKERED: ReadonlySet<string> = AGENT_BROKERED_COMMANDS;

export const BROKERED_READS: ReadonlySet<string> = AGENT_BROKERED_READ_COMMANDS;

/**
 * Every other registered command, listed on purpose: a table test requires each registered command
 * to be in exactly one of READS, BROKERED, READ_ONLY_FORMS and this set, so a new command cannot slip
 * into an agent Turn unseen. Anything not in the others is refused whether or not it is listed here.
 */
export const REFUSED: ReadonlySet<string> = new Set([
  'agents bootstrap',
  'agents build',
  'agents skill install',
  'auth hash-password',
  'definitions install',
  'docs semantic index',
  'docs semantic status',
  'init',
  // The owner's decision on a decision request (#328 S2): never an agent's.
  'notes decide',
  // Giving notes to Tasks and postponing them is the owner's (ADR 0032): never an agent's.
  'notes plan',
  'notes postpone',
  'project bootstrap',
  'specs abandon',
  // The owner's branch update (#264): the owner concludes it, never an agent (a resolver Turn
  // edits, builds and tests; it never updates, continues, aborts or recovers).
  'specs branch abort',
  'specs branch continue',
  'specs branch fetch',
  'specs branch pull',
  'specs branch push',
  'specs branch recover',
  'specs branch status',
  'specs branch update',
  'specs close',
  'specs close-inspect',
  'specs close-recover',
  'specs close-resume',
  'specs create',
  'specs documents abandon',
  'specs documents delete',
  'specs documents flush',
  'specs documents folder',
  'specs documents move',
  'specs documents recover',
  'specs documents rename',
  'specs documents resolve',
  'specs documents retry',
  // Changing a registered document's type is the owner's (the command refuses in broker mode).
  'specs documents retype',
  'specs recover',
  'specs resolve',
  'specs workspace close',
  'specs workspace inspect',
  'specs worktree close',
  'start',
  'tasks status',
  'workflow confirm',
  // The owner's decisions about findings and the answers they save in their own step (ADR 0040):
  // never an agent's, which answers with its finish.
  'workflow findings accept-risk',
  'workflow findings clear-answer',
  'workflow findings dispute',
  'workflow findings mark-fixed',
  'workflow findings reject',
  // The owner's interrupt of an agent attempt (ADR 0036): never an agent's.
  'workflow interrupt',
  'workflow reevaluate-wait',
  'workflow reject',
  'workflow retry-commit',
  'workflow return',
  'workflow start',
  'workflow take-over',
  // The owner's saved answer to a result (ADR 0049): theirs to take back, never an agent's.
  'workflow withdraw-answer',
  // The agents' discarded work (ADR 0037): the owner's to list, restore or drop, never an agent's.
  'workflow work drop',
  'workflow work list',
  'workflow work restore',
]);

/**
 * Commands that are a local read only in their read-only form (#254): each lists the options it
 * may be given inside every agent Turn. Any other option given on the command line refuses it unless
 * {@link ATTEMPT_OPTIONS} allows it, so an option added later stays closed to an agent until someone
 * lists it.
 */
export const READ_ONLY_FORMS: ReadonlyMap<string, readonly string[]> = new Map([
  ['docs check', []],
]);

/**
 * The options of a {@link READ_ONLY_FORMS} command that write ordinary checkout files: allowed in an
 * agent attempt, whose finish attributes and commits what it changed like any other file, and
 * refused in every other Turn. The Turn's scope decides (`scope.describe`), never a step or a role.
 */
export const ATTEMPT_OPTIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ['docs check', ['write']],
]);

export type CommandPlacement = 'read' | 'attempt-write' | 'brokered' | 'brokered-read' | 'refused';

/** The words of a command below the executable: `specs documents add`. */
export function commandPath(command: Command): string {
  const words: string[] = [];
  for (let current: Command | null = command; current?.parent; current = current.parent) {
    words.unshift(current.name());
  }

  return words.join(' ');
}

/**
 * Where a command runs. `given`: the options given on the command line (attribute names), which
 * decide a command of {@link READ_ONLY_FORMS}; without them such a command counts as its read-only form.
 * `attempt-write`: a local write of checkout files, only in an agent attempt.
 */
export function placementOf(path: string, given: readonly string[] = []): CommandPlacement {
  if (BROKERED.has(path)) {
    return 'brokered';
  }

  if (BROKERED_READS.has(path)) {
    return 'brokered-read';
  }

  const allowed = READ_ONLY_FORMS.get(path);
  if (allowed) {
    const beyond = given.filter((option) => !allowed.includes(option));
    const inAttempt = ATTEMPT_OPTIONS.get(path) ?? [];

    return beyond.length === 0
      ? 'read'
      : beyond.every((option) => inAttempt.includes(option))
        ? 'attempt-write'
        : 'refused';
  }

  return READS.has(path) ? 'read' : 'refused';
}

/** The options of `command` given on the command line or the environment, not left at a default. */
function givenOptions(command: Command): string[] {
  return command.options
    .map((option) => option.attributeName())
    .filter((name) => {
      const source = command.getOptionValueSource(name);

      return source !== undefined && source !== 'default';
    });
}

/** Commander's attribute name of an option back in its command-line spelling. */
const kebab = (name: string): string =>
  name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

interface RefusalOutput {
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
}

function report(
  output: RefusalOutput,
  json: boolean | undefined,
  error: { code: string; message: string; details?: unknown; hint?: string },
): never {
  output.stderr(`${error.code}: ${error.message}`);
  if (error.hint !== undefined) {
    output.stderr(`Hint: ${error.hint}`);
  }

  if (json) {
    output.stdout(JSON.stringify({ error }));
  }

  throw new ReportedFailure(error.message, 1);
}

/** The refusal of a write the broker does not know, or of any write when the broker is unusable. */
export function refuse(
  output: RefusalOutput,
  json: boolean | undefined,
  path: string,
  why?: string,
  hint?: string,
): never {
  return report(output, json, {
    code: 'AGENT_SCOPE_REFUSED',
    message: why ?? `"nevo-specflow ${path}" is not available to an agent in this Turn.`,
    hint:
      hint ??
      'This Turn can read, and write only what its scope admits: documents of its Specification (specs documents add, save, classify, accept-initial), agent notes (notes add, resolve, reject, reopen, edit, escalate), in a Session new draft Tasks (tasks create) and, in an agent attempt, Task drafts of a step that produces Tasks (tasks create, edit, remove, and their documents with --task), its finish proposal (workflow finish) and docs check --write. Anything else is for the owner.',
  });
}

/**
 * Runs before every command action. Outside an agent Turn nothing changes. Inside one, a command
 * that is neither a local read nor a brokered write ends here, before it can open the Engine.
 */
export async function guardAgentCommand(
  route: AgentRoute,
  command: Command,
  output: RefusalOutput,
): Promise<void> {
  if (route.kind === 'none') {
    return;
  }

  const path = commandPath(command);
  const given = givenOptions(command);
  const placement = placementOf(path, given);
  const json = command.opts<{ json?: boolean }>().json;
  if (placement === 'read') {
    return;
  }

  if (route.kind === 'broken') {
    refuse(output, json, path, route.message);
  }

  const allowed = READ_ONLY_FORMS.get(path);
  if (allowed) {
    if (placement === 'attempt-write' && mayChangeFiles(await turnScope(route.transport))) {
      return;
    }

    const flags = given
      .filter((option) => !allowed.includes(option))
      .map((option) => `--${kebab(option)}`)
      .join(' ');
    const form = allowed.length
      ? `with at most ${allowed.map((option) => `--${kebab(option)}`).join(', ')}`
      : 'without options';
    refuse(
      output,
      json,
      path,
      `"nevo-specflow ${path} ${flags}" is not available to an agent in this Turn: ${
        placement === 'attempt-write'
          ? 'it changes files, which only an agent attempt of a step may do. Its read-only form runs here'
          : 'only its read-only form runs here'
      }, "nevo-specflow ${path}" ${form}.`,
    );
  }

  if (path === 'tasks status') {
    refuse(
      output,
      json,
      path,
      '"nevo-specflow tasks status" is not available to an agent in this Turn: the owner decides the status of a Task.',
      mayProposeTaskDecisions(await turnScope(route.transport))
        ? `You may ${TASK_DECISIONS_IN_FINISH}`
        : 'Only the finish of a Specification step may propose such a decision, and this Turn is not one. Ask the owner, or record what should be decided with "notes add".',
    );
  }

  if (placement === 'refused') {
    refuse(output, json, path);
  }
}

/** The result of a brokered document write, in the shape the local write prints. */
function resultOf(
  action: 'create' | 'save' | 'classify' | 'authoring' | 'accept-initial',
  value: Extract<Awaited<ReturnType<AgentBrokerTransport['send']>>, { ok: true }>['value'],
  specId: string,
) {
  if (
    value.operation !== 'documents.create' &&
    value.operation !== 'documents.save' &&
    value.operation !== 'documents.classify' &&
    value.operation !== 'documents.authoring' &&
    value.operation !== 'documents.accept-initial'
  ) {
    throw new ReportedFailure('The broker answered another operation.', 1);
  }

  const result = value.result;
  const documents = 'document' in result ? [result.document] : result.documents;

  return {
    operationId: result.operationId,
    specId,
    action,
    documents,
    removedDocumentIds: 'removedDocumentIds' in result ? result.removedDocumentIds : [],
    folders: 'folders' in result ? result.folders : [],
    commit: result.commit,
  };
}

/**
 * Sends one document write to the broker and prints its result like the local write does. A refusal
 * prints its code and reason (what an agent can act on) and exits 1. The request id is the
 * `--operation-id` when given, otherwise derived from the command, so a repeat replays.
 */
export async function runBrokeredDocumentWrite(
  context: RefusalOutput,
  transport: AgentBrokerTransport,
  options: { readonly json?: boolean; readonly operationId?: string },
  action: 'create' | 'save' | 'classify' | 'authoring' | 'accept-initial',
  operation: BrokerOperation & { readonly specId: string },
): Promise<void> {
  let response;
  try {
    response = await transport.send(options.operationId ?? stableRequestId(operation), operation);
  } catch (error) {
    if (error instanceof AgentBrokerClientError) {
      return report(context, options.json, {
        code: 'AGENT_BROKER_UNAVAILABLE',
        message: error.message,
        hint: 'Nothing was written. Repeat the same command; the broker replays a request it already answered.',
      });
    }

    throw error;
  }

  if (!response.ok) {
    return report(context, options.json, {
      code: response.error.code,
      message: response.error.message,
      ...(response.error.details !== undefined ? { details: response.error.details } : {}),
    });
  }

  const result = resultOf(action, response.value, operation.specId);
  if (options.json) {
    context.stdout(JSON.stringify(result));

    return;
  }

  context.stdout(`Operation: ${result.operationId}`);
  context.stdout(`Action: ${result.action}`);
  for (const document of result.documents) {
    context.stdout(`Document: ${document.id} ${document.path} revision ${document.revision}`);
  }

  context.stdout(`Commit: ${commitLine(result.commit)}`);
}

/**
 * The background index catch-up `docs search` may start. Inside an agent Turn there is none: the
 * search may bring a small gap of the index up to date before it answers, but never writes a marker
 * or spawns a process.
 */
export function catchUpLaunchFor<T>(route: AgentRoute, launch: T | undefined): T | undefined {
  return route.kind === 'none' ? launch : undefined;
}

/**
 * Sends one Task draft or finish proposal to the broker and prints what it answered: the JSON value
 * with `--json`, otherwise `lines` of it. A refusal prints its code and reason and exits 1; the
 * request id is derived from the command, so a repeat replays.
 */
export async function runBrokeredWrite(
  context: RefusalOutput,
  transport: AgentBrokerTransport,
  options: { readonly json?: boolean },
  operation: BrokerOperation,
  lines: (
    value: Extract<Awaited<ReturnType<AgentBrokerTransport['send']>>, { ok: true }>['value'],
  ) => readonly string[],
): Promise<void> {
  let response;
  try {
    response = await transport.send(stableRequestId(operation), operation);
  } catch (error) {
    if (error instanceof AgentBrokerClientError) {
      return report(context, options.json, {
        code: 'AGENT_BROKER_UNAVAILABLE',
        message: error.message,
        hint: 'Nothing was written. Repeat the same command; the broker replays a request it already answered.',
      });
    }

    throw error;
  }

  if (!response.ok) {
    return report(context, options.json, {
      code: response.error.code,
      message: response.error.message,
      ...(response.error.details !== undefined ? { details: response.error.details } : {}),
    });
  }

  if (options.json) {
    context.stdout(JSON.stringify(response.value));

    return;
  }

  for (const line of lines(response.value)) {
    context.stdout(line);
  }
}
