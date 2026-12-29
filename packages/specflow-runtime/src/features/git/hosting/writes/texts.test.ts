import { describe, expect, it } from 'vitest';

import { proposedDescription, proposedTitle } from './texts';

const draft = { specification: 'Team  calendar', tasks: ['Add a page', 'Show days'], next: false };

describe('the proposed title', () => {
  it('is the name of the Specification, with a type where the repository has them', () => {
    expect(proposedTitle({ ...draft, typedTitles: false })).toBe('Team calendar');
    expect(proposedTitle({ ...draft, typedTitles: true })).toBe('feat: team calendar');
    expect(
      proposedTitle({ ...draft, specification: 'fix(app): the page', typedTitles: true }),
    ).toBe('fix(app): the page');
    expect([
      ...proposedTitle({ ...draft, specification: '😀'.repeat(300), typedTitles: true }),
    ]).toHaveLength(256);
  });

  it('is of a later one the only Task that finished since', () => {
    const later = { ...draft, next: true, typedTitles: false };
    expect(proposedTitle({ ...later, tasks: ['Show days'] })).toBe('Show days');
    expect(proposedTitle(later)).toBe('Team calendar');
    expect(proposedTitle({ ...later, tasks: [] })).toBe('Team calendar');
  });
});

describe('the proposed description', () => {
  it('fills the empty sections of the template and keeps the rest', () => {
    const template = [
      '## Summary',
      '',
      '<!-- What and why? -->',
      '',
      '## Changes',
      '',
      '- ',
      '',
      '## Checks',
      '',
      '- [ ] tests',
      '',
    ].join('\n');

    expect(proposedDescription(template, draft)).toBe(
      [
        '## Summary',
        '',
        '<!-- What and why? -->',
        '',
        'Team  calendar',
        '',
        '## Changes',
        '',
        '- Add a page',
        '- Show days',
        '',
        '## Checks',
        '',
        '- [ ] tests',
        '',
      ].join('\n'),
    );
  });

  it('puts the Tasks first when the template has no place for them', () => {
    const template = '## Summary\n\nAlways the same.\n';
    expect(proposedDescription(template, draft)).toBe(`- Add a page\n- Show days\n\n${template}`);
    expect(proposedDescription(template, { ...draft, tasks: [] })).toBe(template);
  });

  it('is the list of Tasks without a template', () => {
    expect(proposedDescription(undefined, draft)).toBe('- Add a page\n- Show days');
    expect(proposedDescription(undefined, { ...draft, tasks: [] })).toBe('');
  });
});
