import { describe, expect, it } from 'vitest';

import {
  buildOutputMatcher,
  DEFAULT_BUILD_OUTPUT,
} from '../../../version-control/worktrees/build-output';
import {
  ASKED_FILES_MAX,
  chosenCopies,
  classifyWorktree,
  isDecided,
  withChoice,
  withSizes,
  type StatusPath,
  type WorktreeFacts,
} from './classify';

const options = {
  matchBuildOutput: buildOutputMatcher(DEFAULT_BUILD_OUTPUT),
  specificationFolders: ['specs/active/one/', 'specs/archive/one/'],
};
const classify = (facts: Partial<WorktreeFacts>) =>
  classifyWorktree(
    { status: [], uncompared: [], local: [], localConfig: 'absent', ...facts },
    options,
  );
const status = (...entries: [string, string][]): StatusPath[] =>
  entries.map(([code, path]) => ({ status: code, path }));

const measured = (facts: Partial<WorktreeFacts>, bytes = 1) => {
  const files = classify(facts);

  return withSizes(
    files,
    files.ask.map((file) => ({ ...file, files: 1, bytes })),
  );
};

describe('files of a worktree a Close removes', () => {
  it.each([
    ['a modified tracked file', ' M', 'src/a.ts', 'changed'],
    ['a staged file', 'A ', 'src/bin/a.ts', 'changed'],
    ['an untracked file of the Specification', '??', 'specs/active/one/note.md', 'changed'],
    ['an untracked file of another Specification', '??', 'specs/active/other/note.md', 'untracked'],
    ['an untracked file', '??', 'report.md', 'untracked'],
    ['an untracked file named like build output', '??', 'bin', 'untracked'],
    ['ignored build output', '!!', 'src/App/bin/', 'remove'],
    ['an ignored file that matches a pattern', '!!', 'app/tsconfig.tsbuildinfo', 'remove'],
    ['an ignored folder with a similar name', '!!', 'src/binaries/', 'ignored'],
    ['an ignored file below a build output name', '!!', 'bin/local.db', 'ignored'],
    ['a folder that is not a default pattern', '!!', 'build/', 'ignored'],
    ['a local database', '!!', 'data/app.db', 'ignored'],
  ])('puts %s in its group', (_name, code, path, group) => {
    const contents = classify({ status: status([code, path]) });

    expect({
      changed: contents.changed,
      remove: contents.remove,
      copy: contents.copy,
      ask: contents.ask,
    }).toEqual({
      changed: group === 'changed' ? [path] : [],
      remove: group === 'remove' ? [path] : [],
      copy: [],
      ask: group === 'untracked' || group === 'ignored' ? [{ path, kind: group }] : [],
    });
  });

  it('asks about a link even when its name is build output of a tracked folder', () => {
    expect(classify({ status: [{ status: '??', path: 'linked', link: true }] }).ask).toEqual([
      { path: 'linked', kind: 'link' },
    ]);
  });

  it('copies the notes and scratch files of agents and removes only its own state', () => {
    const contents = classify({
      status: status(['!!', '.nevo/local/']),
      uncompared: ['settings.json'],
      local: [
        { path: '.nevo/local/cache' },
        { path: '.nevo/local/scratch' },
        { path: '.nevo/local/notes.md' },
        { path: '.nevo/local/config.yaml' },
        { path: '.nevo/local/state/workspace-identity.json' },
        { path: '.nevo/local/state/local-config-copy.json' },
        { path: '.nevo/local/state/unknown.json' },
      ],
      localConfig: 'changed',
    });

    expect(contents.remove).toEqual([
      '.nevo/local/cache',
      '.nevo/local/state/workspace-identity.json',
      '.nevo/local/state/local-config-copy.json',
    ]);
    expect(contents.copy).toEqual(['.nevo/local/scratch', '.nevo/local/notes.md']);
    expect(contents.ask).toEqual([
      { path: '.nevo/local/config.yaml', kind: 'local-config' },
      { path: '.nevo/local/state/unknown.json', kind: 'ignored' },
      { path: 'settings.json', kind: 'hidden-change' },
    ]);
  });

  it('removes build output of the scratch folder and copies the rest of it', () => {
    const local = [{ path: '.nevo/local/scratch' }, { path: '.nevo/local/cache' }];
    const buildOutput = new Map([['.nevo/local/scratch/app/bin/', 'bin']]);
    const groups = ({ remove, copy }: ReturnType<typeof classify>) => ({ remove, copy });

    // First, so that a long list does not hide it.
    const remove = [...buildOutput.keys(), '.nevo/local/cache'];
    expect(groups(classify({ local, scratch: { buildOutput, rest: true } }))).toEqual({
      remove,
      copy: ['.nevo/local/scratch'],
    });
    expect(groups(classify({ local, scratch: { buildOutput, rest: false } }))).toEqual({
      remove,
      copy: [],
    });
  });

  it.each([
    ['unchanged', 1, 0],
    ['changed', 0, 1],
    ['unrecorded', 0, 1],
    ['unreadable', 0, 1],
    ['tracked', 0, 0],
  ] as const)('treats a local configuration that is %s', (localConfig, removed, asked) => {
    const contents = classify({ local: [{ path: '.nevo/local/config.yaml' }], localConfig });

    expect([contents.remove.length, contents.ask.length]).toEqual([removed, asked]);
  });
});

describe('the decision about asked files', () => {
  const contents = measured({ status: status(['??', 'a.md'], ['??', 'b.md']) });
  const remove = (paths: string[], seen = contents.seen) =>
    ({ worktree: 'remove', delete: paths, seen }) as const;

  it('copies every file it does not name', () => {
    expect(isDecided(contents, remove(['a.md']))).toBe(true);
    expect(chosenCopies(contents, remove(['a.md']))).toEqual(['b.md']);
    expect(chosenCopies(contents, remove([]))).toEqual(['a.md', 'b.md']);
  });

  it('is refused when it is missing, names another file or was made for another list', () => {
    const later = measured({ status: status(['??', 'a.md'], ['??', 'b.md'], ['??', 'c.md']) });

    expect(isDecided(contents, undefined)).toBe(false);
    expect(isDecided(contents, remove(['c.md']))).toBe(false);
    expect(isDecided(later, remove([]))).toBe(false);
    expect(isDecided(later, { worktree: 'keep' })).toBe(true);
    const grown = measured({ status: status(['??', 'a.md'], ['??', 'b.md']) }, 2);
    expect(isDecided(grown, remove(['a.md']))).toBe(false);
    expect(isDecided(measured({}), undefined)).toBe(true);
  });

  it('can be changed until the deletion has begun', () => {
    const cleanup = { folder: 'one', files: remove([]) };

    expect(withChoice(cleanup, { worktree: 'keep' }).files).toEqual({ worktree: 'keep' });
    expect(withChoice(cleanup, undefined)).toBe(cleanup);
    const settled = { ...cleanup, settled: true } as const;
    expect(withChoice(settled, { worktree: 'keep' })).toBe(settled);
  });

  it('can only keep a worktree with another repository or with too many asked files', () => {
    const nested = measured({ keepOnly: 'nested-repository' });
    const many = measured({
      status: status(
        ...Array.from({ length: ASKED_FILES_MAX + 1 }, (_, i): [string, string] => ['??', 'f' + i]),
      ),
    });

    expect([nested.keepOnly, many.keepOnly]).toEqual(['nested-repository', 'too-many-files']);
    expect(isDecided(nested, remove([], nested.seen))).toBe(false);
    expect(isDecided(many, remove([], many.seen))).toBe(false);
    expect(isDecided(many, { worktree: 'keep' })).toBe(true);
  });
});
