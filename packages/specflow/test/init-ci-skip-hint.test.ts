import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ciSkipHint, runsForRecords } from '../src/init/ci-skip-hint';

let root = '';
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nevo-init-ci-'));
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function workflow(name: string, text: string): Promise<string> {
  const path = join(root, '.github', 'workflows', name);
  await mkdir(join(root, '.github', 'workflows'), { recursive: true });
  await writeFile(path, text);

  return path;
}

describe('a workflow that runs for a change of specs/ alone', () => {
  it.each([
    ['one event', 'on: push', true],
    ['a list', 'on: [push, workflow_dispatch]', true],
    ['a mapping without filters', 'on:\n  pull_request:\n', true],
    ['a quoted key', '"on":\n  pull_request:\n    branches: [main]\n', true],
    ['a filter for other paths', "on:\n  push:\n    paths-ignore: ['docs/**']\n", true],
    ['src/specs/, another folder', "on: push\nenv:\n  DIR: 'src/specs/'\n", true],
    ['tags next to branches', 'on:\n  push:\n    tags: [v*]\n    branches: [main]\n', true],
    ['the filter is there', "on:\n  push:\n    paths-ignore: ['specs/**']\n", false],
    [
      'a condition names the folder',
      'on: push\njobs:\n  a:\n    if: "!startsWith(x, \'specs/\')"\n',
      false,
    ],
    ['only the listed paths', "on:\n  push:\n    paths: ['src/**']\n", false],
    ['tags alone', 'on:\n  push:\n    tags: [v*]\n', false],
    ['other events', 'on:\n  schedule:\n    - cron: 0 4 * * *\n  workflow_dispatch:\n', false],
    ['no events', 'name: x\n', false],
    ['not YAML', 'on: [push\n', false],
    ['empty', '', false],
  ])('%s', (_name, text, runs) => {
    expect(runsForRecords(text)).toBe(runs);
  });
});

describe('the hint of init', () => {
  it('names the file, gives both ways and changes nothing', async () => {
    const path = await workflow('ci.yml', 'on: push\n');
    await workflow('release.yaml', 'on:\n  push:\n    tags: [v*]\n');
    await workflow('notes.txt', 'on: push\n');

    expect(await ciSkipHint(root)).toBe(
      [
        'ci.yml also runs when only specs/ changes. To skip those runs:',
        "- no required checks: add paths-ignore: ['specs/**']. Close then merges the archive after 3 minutes without a check.",
        '- required checks: use an if: on the job. A path filter would block the merge.',
      ].join('\n'),
    );
    expect(await readFile(path, 'utf8')).toBe('on: push\n');
  });

  it('names two files and counts the others', async () => {
    await workflow('a.yml', 'on: push\n');
    await workflow('b.yml', 'on: push\n');
    expect(await ciSkipHint(root)).toMatch(/^a\.yml and b\.yml also run when/u);

    await workflow('c.yaml', 'on: push\n');
    expect(await ciSkipHint(root)).toMatch(/^a\.yml, b\.yml and 1 more also run when/u);
  });

  it('says nothing without workflows', async () => {
    expect(await ciSkipHint(root)).toBeUndefined();
  });
});
