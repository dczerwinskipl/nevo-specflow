import { validateSpecificationFolders } from '@nevo/specflow-engine';
import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';

import { createValidateCommand } from './validate';

// The check itself is the Engine's: the choice of the checkout and the output are under test.
vi.mock('@nevo/specflow-engine', () => ({ validateSpecificationFolders: vi.fn() }));
vi.mock('../engine-at', () => ({
  engineAt: vi.fn(() => Promise.resolve({ context: { workspace: { root: '/checkout' } } })),
}));

async function validate(...args: string[]) {
  const stdout: string[] = [];
  const command = createValidateCommand({ cwd: '/work', stdout: (line) => stdout.push(line) });
  const outcome = await command.parseAsync(args, { from: 'user' }).then(
    () => 'passed',
    (error: Error) => error.message,
  );

  return { stdout, outcome };
}

it('names each problem, and fails for an error only', async () => {
  const problem = { source: 'specs/active/a/specification.yaml', code: 'C', message: 'Why.' };
  const report = (severity: 'error' | 'warning') => ({
    specifications: 1,
    problems: [{ severity, ...problem }],
    hasErrors: severity === 'error',
  });
  vi.mocked(validateSpecificationFolders).mockResolvedValueOnce(report('warning'));
  expect(await validate()).toEqual({
    stdout: ['/checkout (1 Specifications)', 'warning: specs/active/a/specification.yaml [C] Why.'],
    outcome: 'passed',
  });

  vi.mocked(validateSpecificationFolders).mockResolvedValueOnce(report('error'));
  expect(await validate('other', '--json')).toEqual({
    stdout: [JSON.stringify({ reports: [{ path: resolve('/work/other'), ...report('error') }] })],
    outcome: 'The Specifications have errors.',
  });
});
