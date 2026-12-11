import { describe, expect, it } from 'vitest';

import type { DirtyPathFact } from './attribution';
import {
  classifyWhitespaceOnly,
  parseNumstat,
  whitespaceCandidates,
  whitespaceOnlyMessage,
} from './whitespace';

// `git diff --numstat -z --no-renames HEAD`, plain and ignoring whitespace, as Git prints them.
const numstat = (...lines: string[]) => lines.map((line) => `${line}\0`).join('');

describe('whitespace-only changes', () => {
  it('parses numstat records, binary files included', () => {
    expect([...parseNumstat(numstat('-\t-\tlogo.png', '2\t1\tsrc/a b.ts'))]).toEqual([
      ['logo.png', { binary: true }],
      ['src/a b.ts', { added: 2, deleted: 1 }],
    ]);
  });

  it('flags whitespace, line-ending and normalized line-ending changes, never real or binary ones', () => {
    const plain = numstat(
      '3\t3\tApp/App.csproj', // CRLF written over LF: every line differs
      '1\t1\tsrc/indent.ts', // only indentation changed
      '1\t1\tsrc/real.ts',
      '-\t-\tlogo.png',
      // src/autocrlf.ts: dirty in status, no diff (Git normalizes its line endings)
    );
    const ignoring = numstat('1\t1\tsrc/real.ts', '-\t-\tlogo.png');

    expect(
      classifyWhitespaceOnly(
        ['App/App.csproj', 'src/indent.ts', 'src/real.ts', 'logo.png', 'src/autocrlf.ts'],
        plain,
        ignoring,
      ),
    ).toEqual(['App/App.csproj', 'src/indent.ts', 'src/autocrlf.ts']);
  });

  it('never flags an entry with no line changed: a mode change, or content back to HEAD', () => {
    // `0 0` in both diffs (chmod +x; or a staged change undone in the worktree).
    const plain = numstat('0\t0\tbin/run.sh', '0\t0\tsrc/back.ts');

    expect(classifyWhitespaceOnly(['bin/run.sh', 'src/back.ts'], plain, plain)).toEqual([]);
  });

  it('considers only tracked files that are still there', () => {
    const fact = (path: string, extra: Partial<DirtyPathFact> = {}): DirtyPathFact => ({
      path,
      sha256: 'a'.repeat(64),
      added: false,
      status: ' M',
      area: { kind: 'code' },
      ...extra,
    });
    const facts = {
      paths: [
        fact('modified.ts'),
        fact('new.ts', { added: true, status: '??' }),
        fact('gone.ts', { sha256: null, status: ' D' }),
        fact('not-accepted.ts'),
      ],
      incomplete: false,
    };

    expect(whitespaceCandidates(facts, ['modified.ts', 'new.ts', 'gone.ts'])).toEqual([
      'modified.ts',
    ]);
    expect(whitespaceCandidates(undefined, ['modified.ts'])).toEqual([]);
  });

  it('tells the agent to rewrite the file or explain it, never to use Git to undo it', () => {
    const message = whitespaceOnlyMessage(['App/App.csproj']);

    expect(message).toContain('App/App.csproj');
    expect(message).toContain('file tool');
    expect(message).not.toMatch(/git (restore|checkout|reset|stash)/u);
  });
});
