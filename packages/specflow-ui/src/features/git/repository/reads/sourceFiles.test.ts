import { expect, it } from 'vitest';
import { inTreeOrder } from './sourceFiles';

it('puts files in the order of the changes beside them, the records of SpecFlow last', () => {
  const files = [
    { path: '.nevo/specs/a.json', status: 'M', kind: 'specflow-record' },
    { path: 'src/b.ts', status: 'M' },
    { path: 'README.md', status: 'A' },
    { path: 'src/app/z.ts', status: 'M' },
  ] as const;

  expect(inTreeOrder(files).map(({ path }) => path)).toEqual([
    'src/app/z.ts',
    'src/b.ts',
    'README.md',
    '.nevo/specs/a.json',
  ]);
});
