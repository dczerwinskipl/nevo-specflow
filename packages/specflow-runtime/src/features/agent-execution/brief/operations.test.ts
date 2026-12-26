import { describe, expect, it } from 'vitest';

import { AGENT_COMMAND_USAGE, AGENT_COMMANDS } from '@nevo/specflow-contracts/runtime';
import { deriveAgentScope } from '@nevo/specflow-engine';

import { readOperations, writeOperations } from './operations';

const scope = deriveAgentScope({ kind: 'ad-hoc', specId: 'S1' });
const form = { specId: 'S1' };

describe('brief operations', () => {
  it('lists exactly the writes the scope admits, from the shared command table', () => {
    const listed = writeOperations(scope, form).map((operation) => operation.path);

    expect(listed).toEqual(
      scope.operations.map((operation) =>
        Object.keys(AGENT_COMMANDS).find((key) => AGENT_COMMANDS[key]?.operation === operation),
      ),
    );
    expect(listed.every((path) => AGENT_COMMANDS[path]?.placement === 'brokered')).toBe(true);
    expect(
      readOperations(form).every((entry) => AGENT_COMMANDS[entry.path]?.placement === 'read'),
    ).toBe(true);
  });

  it("lists notes add for an ad-hoc Turn of a Specification's Session (ADR 0031)", () => {
    const notes = writeOperations(scope, form).find((operation) => operation.path === 'notes add');

    expect(notes?.form).toBe(
      'nevo-specflow notes add S1 --kind (issue | idea) --title <title> (--content-file <file> | --stdin) [--target-task <task-id> | --decision (--recommend <text> --because <text> [--recommend-return <step>] | --no-recommendation)] [--ref <path[:line[-endLine]]>]',
    );
    expect(notes?.purpose).not.toMatch(/your attempt/);
  });

  it('lists only the classify write for a classify-only scope', () => {
    const narrowed = { ...scope, operations: ['documents.classify'] as const };

    expect(writeOperations(narrowed, form).map((operation) => operation.path)).toEqual([
      'specs documents classify',
    ]);
  });

  it('explains each option a form names with the meaning the CLI program declares', () => {
    const finish = writeOperations(
      { ...scope, operations: ['workflow.finish'] as const },
      { specId: 'S1', attempt: { step: 'breakdown', attempt: 1 }, results: [], draftTasks: true },
    )[0]!;
    const meaning = (flag: string) =>
      AGENT_COMMAND_USAGE['workflow finish']!.options.find((option) => option.long === flag)!
        .description;

    expect(finish.options).toContainEqual({
      flags: '--tasks-file <path>',
      description: meaning('--tasks-file'),
    });
    expect(finish.options.map((option) => option.flags)).not.toContain('--project-root <path>');
    expect(meaning('--tasks-file')).not.toBe('');
  });

  it('names the Task files of a finish only where the step takes them', () => {
    const form = (context: object) =>
      writeOperations(
        { ...scope, operations: ['workflow.finish'] as const },
        { specId: 'S1', ...context },
      )[0]!;

    expect(form({ taskId: 'T1' }).form).not.toMatch(/--tasks-file|--task-decisions-file/);
    expect(form({ draftTasks: true }).form).toContain(' --tasks-file <file>');
    const deciding = form({ taskDecisions: true });
    expect(deciding.form).toContain('[--task-decisions-file <file>]');
    // The keys and an example come with the option's meaning.
    expect(
      deciding.options.find((option) => option.flags.startsWith('--task-decisions-file'))
        ?.description,
    ).toContain('[{"taskId": "create-adapter", "status": "ready", "reason": ');
  });

  it('lets a Task-drafting step set the context of its Tasks, sections included', () => {
    const drafting = writeOperations(
      { ...scope, operations: ['tasks.create', 'tasks.edit'] as const },
      form,
    );

    expect(drafting).toHaveLength(2);
    for (const operation of drafting) {
      expect(operation.form).toContain('[--context <kind:value>] [--context-file <file>]');
      expect(operation.options.map((option) => option.flags)).toContain('--context <kind:value>');
    }

    expect(
      AGENT_COMMAND_USAGE['tasks create']!.options.find((option) => option.long === '--context')!
        .description,
    ).toContain('<id>#<section>');
  });

  it('adds --task for a Task subject and --template only with template ids', () => {
    // The document writes (agent notes name no subject: --target-task, --task of a resolution).
    const task = writeOperations(
      {
        ...scope,
        operations: scope.operations.filter(
          (operation) => operation.startsWith('documents.') && operation !== 'documents.authoring',
        ),
      },
      { specId: 'S1', taskId: 'T1', templateIds: ['t'] },
    ).map((operation) => operation.form);
    expect(task.every((text) => text.includes('--task T1'))).toBe(true);
    expect(task.join('\n')).not.toContain('--template');
    expect(writeOperations(scope, form)[0]!.form).not.toContain('--template');
    expect(writeOperations(scope, { ...form, templateIds: ['t'] })[0]!.form).toContain(
      '--template',
    );
  });
});
