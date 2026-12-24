// Integration (real Git): which texts an agent attempt's record may hold (ADR 0041). The text of a
// profile and of a role's instructions counts as committed only when the working file the agent is given
// says what `HEAD` says; every other state of the file, and a Git that cannot tell, leaves the text out.
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';
import { parse } from 'yaml';

import { sha256Hex } from '../../src/hash';
import { configurationOf } from '../../src/workflow/agent/attempt-configuration';
import { committedText, instructionsOf } from '../../src/workflow/agent/context/committed-text';
import { commitStaged, git } from '../support/git-project';

const PROFILE = 'roles/writer.md';
const DEFINITION = 'definitions/writer.yaml';
const definition = (instructions: string, title = 'Writer') =>
  `id: writer\ntitle: ${title}\ninstructions: |\n  ${instructions}\n  Second line.\n`;

let root: string;

const put = async (path: string, content: string) => {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
};

const both = async (word: string) => {
  await put(PROFILE, `# Writer\n${word}\n`);
  await put(DEFINITION, definition(word));
};

const commitAll = () => {
  git(root, 'add', '-A');
  commitStaged(root, 'all');
};

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'committed-text-')));
  git(root, 'init', '-q');
  git(root, 'config', '--local', 'core.autocrlf', 'false');
  await put('README.md', 'x\n');
  commitAll();
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
});

/** What a Turn given the files as they are now records of them. */
async function recorded() {
  const text = await readFile(join(root, PROFILE), 'utf8');
  const { id, title, instructions } = parse(await readFile(join(root, DEFINITION), 'utf8')) as {
    id: string;
    title: string;
    instructions: string;
  };
  const { configuration, profile } = await configurationOf(
    {
      archetype: () => ({ id, title, description: 'x', instructions, providers: [] }),
    } as never,
    {
      singleFileText: () => Promise.resolve(text),
      committedText: () => committedText(root, PROFILE),
      committedInstructions: async () => instructionsOf(await committedText(root, DEFINITION)),
    } as never,
    { kind: 'specification', specId: 'x' },
    { annotations: { archetype: 'writer' } } as never,
    { archetype: 'writer', path: PROFILE, bytes: 1, sha256: sha256Hex(text) },
    undefined,
  );

  return {
    profile: profile?.text,
    profileLeftOut: configuration.profile?.textLeftOut,
    instructions: configuration.instructions?.text,
    instructionsLeftOut: configuration.instructions?.textLeftOut,
  };
}

const LEFT_OUT = {
  profile: undefined,
  profileLeftOut: true,
  instructions: undefined,
  instructionsLeftOut: true,
};
const held = (word: string) => ({
  profile: `# Writer\n${word}\n`,
  profileLeftOut: undefined,
  instructions: `${word}\nSecond line.\n`,
  instructionsLeftOut: undefined,
});

it('holds the texts that are committed and unchanged', async () => {
  await both('Same.');
  commitAll();

  expect(await recorded()).toEqual(held('Same.'));
});

it.each([
  ['core.autocrlf', () => git(root, 'config', '--local', 'core.autocrlf', 'true')],
  ['an eol attribute', () => put('.gitattributes', '* text eol=crlf\n')],
])('holds them in a clean checkout with CRLF by %s', async (_case, configure) => {
  await configure();
  await both('Same.');
  commitAll();
  await rm(join(root, PROFILE));
  await rm(join(root, DEFINITION));
  git(root, 'checkout', '--', '.');
  expect(await readFile(join(root, PROFILE), 'utf8')).toBe('# Writer\r\nSame.\r\n');
  expect(git(root, 'status', '--porcelain')).toBe('');

  expect(await recorded()).toEqual(held('Same.'));

  await put(PROFILE, '# Writer\r\nSame. \r\n');
  expect(await recorded()).toMatchObject({ profile: undefined, profileLeftOut: true });
});

it.each<[string, () => Promise<unknown>]>([
  ['untracked', () => both('New.')],
  [
    'ignored',
    async () => {
      await put('.gitignore', 'roles/\ndefinitions/\n');
      commitAll();
      await both('New.');
    },
  ],
  [
    'staged but not committed',
    async () => {
      await both('New.');
      git(root, 'add', '-A');
    },
  ],
  [
    'changed in the working tree',
    async () => {
      await both('Old.');
      commitAll();
      await both('New.');
    },
  ],
  [
    'changed and staged',
    async () => {
      await both('Old.');
      commitAll();
      await both('New.');
      git(root, 'add', '-A');
    },
  ],
  [
    'committed on another branch only',
    async () => {
      const branch = git(root, 'symbolic-ref', '--short', 'HEAD');
      git(root, 'checkout', '-q', '-b', 'other');
      await both('New.');
      commitAll();
      git(root, 'checkout', '-q', branch);
      await both('New.');
    },
  ],
  [
    'in a folder without Git',
    async () => {
      await both('New.');
      commitAll();
      await rm(join(root, '.git'), { recursive: true, force: true, maxRetries: 6 });
    },
  ],
  [
    'in a repository without a commit',
    async () => {
      git(root, 'checkout', '-q', '--orphan', 'empty');
      await both('New.');
    },
  ],
  [
    'in a repository Git cannot read',
    async () => {
      await both('New.');
      commitAll();
      await writeFile(join(root, '.git', 'HEAD'), 'broken');
    },
  ],
])('leaves out the texts of files that are %s', async (_case, arrange) => {
  await arrange();

  expect(await recorded()).toEqual(LEFT_OUT);
});

it('judges the instructions, not the rest of the definition file', async () => {
  await both('Same.');
  commitAll();
  await put(DEFINITION, definition('Same.', 'Another title'));

  expect(await recorded()).toEqual(held('Same.'));
});
