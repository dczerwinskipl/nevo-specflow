import { describe, expect, it } from 'vitest';
import { markdownTarget } from './markdownTarget';

const from = '.nevo/agents/instructions/role.md';

describe('markdownTarget', () => {
  it.each([
    ['git.md', '.nevo/agents/instructions/git.md'],
    ['./shared/git.md#commits', '.nevo/agents/instructions/shared/git.md'],
    ['../../agent-instructions.md?plain=1', '.nevo/agent-instructions.md'],
    ['../../../docs/My%20guide.MDX', 'docs/My guide.MDX'],
    ['/docs/guide.md', 'docs/guide.md'],
  ])('opens %s from the folder of the file', (href, path) => {
    expect(markdownTarget(from, href)).toEqual({ kind: 'file', path });
  });

  it.each(['https://example.com/a.md', 'HTTP://example.com', 'mailto:anna@example.com'])(
    'leaves %s to the browser',
    (href) => {
      expect(markdownTarget(from, href)).toEqual({ kind: 'external' });
    },
  );

  it.each([
    undefined,
    '',
    '#rules',
    '../config.yaml',
    '../../../../other/readme.md',
    '//example.com/readme.md',
    'file:///etc/readme.md',
    'C:/readme.md',
    'javascript:alert(1)//a.md',
    'bad%E0%A4.md',
    '../',
  ])('leads nowhere from %s', (href) => {
    expect(markdownTarget(from, href)).toEqual({ kind: 'none' });
  });
});
