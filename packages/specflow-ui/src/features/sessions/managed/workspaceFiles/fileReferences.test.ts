import { describe, expect, it } from 'vitest';
import {
  classifyMarkdownHref,
  linkifyWorkspaceFileReferences,
  parseFileReferenceToken,
} from './fileReferences';

describe('parseFileReferenceToken', () => {
  it('parses relative paths, line numbers, columns, and line ranges', () => {
    expect(parseFileReferenceToken('src/Services/OrderService.cs')).toEqual({
      path: 'src/Services/OrderService.cs',
    });
    expect(parseFileReferenceToken('src/Services/OrderService.cs:42')).toEqual({
      path: 'src/Services/OrderService.cs',
      line: 42,
    });
    expect(parseFileReferenceToken('src/Services/OrderService.cs:42:10')).toEqual({
      path: 'src/Services/OrderService.cs',
      line: 42,
      column: 10,
    });
    expect(parseFileReferenceToken('src/Services/OrderService.cs:42-50')).toEqual({
      path: 'src/Services/OrderService.cs',
      line: 42,
      endLine: 50,
    });
    expect(parseFileReferenceToken('src/Services/OrderService.cs#L42-L50')).toEqual({
      path: 'src/Services/OrderService.cs',
      line: 42,
      endLine: 50,
    });
  });

  it('parses Windows and Unix absolute paths and file:// URIs', () => {
    expect(parseFileReferenceToken('D:\\repos\\app\\src\\OrderService.cs:15')).toEqual({
      path: 'D:\\repos\\app\\src\\OrderService.cs',
      line: 15,
    });
    expect(parseFileReferenceToken('file:///d:/repos/app/src/OrderService.cs#L42-L50')).toEqual({
      path: 'd:/repos/app/src/OrderService.cs',
      line: 42,
      endLine: 50,
    });
  });

  it('parses root filenames with line numbers and Markdown links with spaces', () => {
    expect(parseFileReferenceToken('Program.cs:42')).toEqual({
      path: 'Program.cs',
      line: 42,
    });
    expect(parseFileReferenceToken('README.md:15')).toEqual({
      path: 'README.md',
      line: 15,
    });
    expect(classifyMarkdownHref('src/My File.cs:10')).toEqual({
      kind: 'file',
      reference: { path: 'src/My File.cs', line: 10 },
    });
    expect(classifyMarkdownHref('Program.cs:42')).toEqual({
      kind: 'file',
      reference: { path: 'Program.cs', line: 42 },
    });
    expect(classifyMarkdownHref('README.md:15')).toEqual({
      kind: 'file',
      reference: { path: 'README.md', line: 15 },
    });
  });

  it('ignores external URLs, timestamps, and version numbers', () => {
    expect(parseFileReferenceToken('https://example.com/foo.ts:42')).toBeUndefined();
    expect(parseFileReferenceToken('12:30')).toBeUndefined();
    expect(parseFileReferenceToken('v1.2.3')).toBeUndefined();
    expect(parseFileReferenceToken('e.g.')).toBeUndefined();
  });
});

describe('linkifyWorkspaceFileReferences and classifyMarkdownHref', () => {
  it('linkifies prose and inline-code references from Claude, Codex, and Antigravity', () => {
    const input = [
      'Updated `src/Services/OrderService.cs:42:10` and src/index.ts:12.',
      'See [OrderService](file:///d:/repo/src/Services/OrderService.cs#L10-L20) and [Docs](docs/guide.md).',
      'External [Site](https://example.com/docs/guide.md) stays external.',
      '```ts',
      'const path = "src/Services/OrderService.cs:42";',
      '```',
    ].join('\n');

    const output = linkifyWorkspaceFileReferences(input);
    expect(output).toContain('[`src/Services/OrderService.cs:42:10`](#nevo-workspace-file=');
    expect(output).toContain('[src/index.ts:12](#nevo-workspace-file=');
    expect(output).toContain('[OrderService](#nevo-workspace-file=');
    expect(output).toContain('[Docs](docs/guide.md)');
    expect(output).toContain('[Site](https://example.com/docs/guide.md)');
    // Fenced code block untouched
    expect(output).toContain('const path = "src/Services/OrderService.cs:42";');
  });

  it('leaves a reference to an artifact version alone, also when its title names a file', () => {
    const address = 'artifact:0b8f6c1e-3d52-4a7e-9c41-5f2a7d9e1c30@2';
    const source = `![Reschedule](${address})\n![src/app.ts](${address})\nSee ${address}.`;
    expect(linkifyWorkspaceFileReferences(source)).toBe(source);
  });

  it('treats extensionless local paths like /etc/hosts as file references, never external navigation', () => {
    expect(parseFileReferenceToken('/etc/hosts')).toEqual({ path: '/etc/hosts' });
    expect(classifyMarkdownHref('/etc/hosts')).toEqual({
      kind: 'file',
      reference: { path: '/etc/hosts' },
    });
    expect(classifyMarkdownHref('docs/Makefile')).toEqual({
      kind: 'file',
      reference: { path: 'docs/Makefile' },
    });
    expect(linkifyWorkspaceFileReferences('Check /etc/hosts now')).toContain(
      '[/etc/hosts](#nevo-workspace-file=',
    );
  });

  it('blocks unsafe schemes and preserves external links', () => {
    expect(classifyMarkdownHref('https://example.com')).toEqual({ kind: 'external' });
    expect(classifyMarkdownHref('#heading')).toEqual({ kind: 'external' });
    expect(classifyMarkdownHref('javascript:alert(1)')).toEqual({ kind: 'blocked' });
    expect(classifyMarkdownHref('src/foo.ts:42')).toEqual({
      kind: 'file',
      reference: { path: 'src/foo.ts', line: 42 },
    });
  });
});
