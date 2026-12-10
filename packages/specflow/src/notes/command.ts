import type { AgentNoteKind, AgentNoteRef } from '@nevo/specflow-contracts/documents';
import { listAgentNotes, readAgentNote } from '@nevo/specflow-engine';
import { Command, InvalidArgumentError, Option } from 'commander';

import type { AgentBrokerTransport } from '../agent-broker/client';
import { refuse, runBrokeredWrite } from '../agent-broker/routing';
import { commitLine } from '../documents/present';
import { readContentInput } from '../documents/content-input';
import { runExecution, type ExecutionOutput } from '../execution-session';
import { noteLines, noteListLines } from './present';
import { collectRef } from './ref-input';

export interface NotesCommandContext extends ExecutionOutput {
  readonly cwd: string;
  /** Reads all of standard input (`--stdin`). */
  readonly readStdin?: () => Promise<string>;
  /** Inside an agent Turn: the Runtime's broker, to which `add` sends the note. */
  readonly broker?: AgentBrokerTransport;
}

interface CommonOptions {
  readonly projectRoot?: string;
  readonly json?: boolean;
}

/**
 * `nevo-specflow notes ...`: the agent notes of a Specification (ADR 0031). `add` records a note of
 * the running agent Turn through the Runtime's broker (only inside an agent Turn: an agent attempt's,
 * or a Specification Session's ad-hoc Turn; the Engine fills its source from the Turn's binding);
 * `list` and `read` are local reads.
 *
 * Exit codes: 0 success; 1 a refusal (`CODE: message` on stderr) or another failure; 2 a usage error.
 */
export function createNotesCommand(context: NotesCommandContext): Command {
  const notes = new Command('notes').description(
    'Agent notes of a Specification: non-blocking observations agents record',
  );
  const common = (command: Command): Command =>
    command
      .option('--project-root <path>', 'Require this verified Project Home root')
      .option('--json', 'Print the result as JSON');

  common(
    notes
      .command('add')
      .description('Record a non-blocking observation for the owner (only inside an agent Turn)')
      .argument('<spec-id>', 'Specification UUID')
      .addOption(
        new Option('--kind <kind>', 'issue or idea')
          .choices(['issue', 'idea'])
          .makeOptionMandatory(),
      )
      .requiredOption('--title <title>', 'A short title')
      .option('--content-file <path>', 'The body (Markdown), read from this file')
      .option('--stdin', 'The body (Markdown), read from standard input')
      .option('--target-task <task-id>', 'The Task the note is about (default: the Specification)')
      .option(
        '--ref <path[:line[-endLine]]>',
        'A checkout-relative file it points at (repeatable)',
        collectRef,
        [] as AgentNoteRef[],
      ),
  ).action(
    async (
      specId: string,
      options: CommonOptions & {
        kind: AgentNoteKind;
        title: string;
        contentFile?: string;
        stdin?: boolean;
        targetTask?: string;
        ref: AgentNoteRef[];
      },
      command: Command,
    ) => {
      if ((options.contentFile !== undefined) === (options.stdin === true)) {
        command.error('Give exactly one of --content-file and --stdin.');
      }

      if (context.broker === undefined) {
        refuse(
          context,
          options.json,
          'notes add',
          '"nevo-specflow notes add" records a note of a running agent Turn; it runs only inside an agent Turn.',
        );
      }

      const body = await readContentInput(options, context);
      await runBrokeredWrite(
        context,
        context.broker,
        options,
        {
          name: 'notes.add',
          specId,
          kind: options.kind,
          title: options.title,
          body,
          ...(options.targetTask !== undefined ? { targetTaskId: options.targetTask } : {}),
          ...(options.ref.length > 0 ? { refs: options.ref } : {}),
        },
        (value) => {
          const result = value.operation === 'notes.add' ? value.result : undefined;

          return [
            `${result?.kind === 'replayed' ? 'Already recorded' : 'Recorded'} agent note ${result?.noteId ?? ''}. Continue your work; the note changes nothing else.`,
            ...(result?.commit !== undefined ? [`Commit: ${commitLine(result.commit)}`] : []),
          ];
        },
      );
    },
  );

  common(
    notes
      .command('list')
      .description("List a Specification's agent notes, oldest first")
      .argument('<spec-id>', 'Specification UUID')
      .option('--target-task <task-id>', 'Only the notes about this Task'),
  ).action(async (specId: string, options: CommonOptions & { targetTask?: string }) => {
    await runExecution(context, options, 'read', async ({ workflow }) => {
      const found = await listAgentNotes(
        workflow,
        specId,
        options.targetTask !== undefined ? { targetTaskId: options.targetTask } : {},
      );
      emit(options, { notes: found }, noteListLines(found));
    });
  });

  common(
    notes
      .command('read')
      .description('Show one agent note')
      .argument('<spec-id>', 'Specification UUID')
      .argument('<note-id>', 'Note id', (value: string) => {
        if (value.length === 0) {
          throw new InvalidArgumentError('Give a note id.');
        }

        return value;
      }),
  ).action(async (specId: string, noteId: string, options: CommonOptions) => {
    await runExecution(context, options, 'read', async ({ workflow }) => {
      const note = await readAgentNote(workflow, specId, noteId);
      emit(options, { note }, noteLines(note));
    });
  });

  function emit(options: CommonOptions, json: unknown, lines: readonly string[]): void {
    if (options.json) {
      context.stdout(JSON.stringify(json));

      return;
    }

    for (const line of lines) {
      context.stdout(line);
    }
  }

  return notes;
}
