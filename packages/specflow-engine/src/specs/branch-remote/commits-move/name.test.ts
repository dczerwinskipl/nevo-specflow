import { expect, it } from 'vitest';

import { specificationSlugFromTitle } from '../../model';
import { proposeName } from './name';

const sha = 'abcdef0'.padEnd(40, '0');
const none = { local: [], remote: [] };

it.each([
  ['docs(readme): fix the link', 'docs/fix-the-link'],
  ['feat!: a page', 'feature/a-page'],
  ['Zażółć gęślą jaźń', 'feature/zazolc-gesla-jazn'],
  ['fix: 修正', 'fix/commits-abcdef0'],
  [
    'chore: bring every one of the settings of the formatter up to date',
    'chore/bring-every-one-of-the-settings-of-the-formatter',
  ],
])('names a branch after "%s"', (subject, name) => {
  expect(proposeName({ subject, sha }, none)).toBe(name);
});

it('passes by a name that is taken here or on the remote', () => {
  const names = { local: ['fix/a', 'Fix/A-2'], remote: ['fix/a-3/b'] };

  expect(proposeName({ subject: 'fix: a', sha }, names)).toBe('fix/a-4');
});

it('leaves the slug of a Specification as it was', () => {
  expect(specificationSlugFromTitle(' Łódź: a page! ', sha)).toBe('lodz-a-page');
  expect(specificationSlugFromTitle('修正', sha)).toBe('spec-abcdef00');
});
