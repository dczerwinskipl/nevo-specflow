import { describe, expect, it } from 'vitest';

import { createProgram } from '../program';

describe('workflow finish --help', () => {
  it('shows a Task decision, and what happens to the changed files of a suspended Task', () => {
    const program = createProgram({
      stdout: () => undefined,
      stderr: () => undefined,
      cwd: '.',
      environment: {},
    });
    const finish = program.commands
      .find((command) => command.name() === 'workflow')!
      .commands.find((command) => command.name() === 'finish')!;
    let help = '';
    finish.configureOutput({ writeOut: (text) => (help += text) });
    finish.outputHelp();

    // Commander wraps the descriptions to the terminal width.
    const text = help.replace(/\s+/g, ' ');
    expect(text).toContain('[{"taskId": "create-adapter", "status": "ready", "reason": ');
    expect(text).toContain('set-aside secured on a private ref');
    expect(text).toContain('--feedback-file <path>');
  });
});
