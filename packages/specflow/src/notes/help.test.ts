import { describe, expect, it } from 'vitest';

import {
  AGENT_DECISION_REQUEST_INSTRUCTIONS,
  AGENT_NOTES_HANDLING_INSTRUCTIONS,
} from '@nevo/specflow-contracts/documents';

import { createProgram } from '../program';

describe('notes --help', () => {
  it("gives an agent without a brief the owner's instructions and every note command form", () => {
    const program = createProgram({
      stdout: () => undefined,
      stderr: () => undefined,
      cwd: '.',
      environment: {},
    });
    const notes = program.commands.find((command) => command.name() === 'notes')!;
    let help = '';
    notes.configureOutput({ writeOut: (text) => (help += text) });
    notes.outputHelp();

    expect(help).toContain('record it with "notes add", never as a document');
    expect(help).toContain(AGENT_NOTES_HANDLING_INSTRUCTIONS);
    expect(help).toContain(AGENT_DECISION_REQUEST_INSTRUCTIONS);
    for (const form of [
      'nevo-specflow notes add <spec-id> --kind (issue | idea)',
      'nevo-specflow notes list <spec-id> [--status (open | done | rejected | all)]',
      'nevo-specflow notes read <spec-id> <note-id>',
      'nevo-specflow notes resolve <spec-id> <note-id> --as',
      'nevo-specflow notes reject <spec-id> <note-id>',
      'nevo-specflow notes reopen <spec-id> <note-id>',
      'nevo-specflow notes edit <spec-id> <note-id>',
      'nevo-specflow notes escalate <spec-id> <note-id>',
    ]) {
      expect(help).toContain(form);
    }
  });
});
