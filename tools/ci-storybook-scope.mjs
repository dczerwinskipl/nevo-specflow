import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { packageShards } from './ci-package-shards.mjs';

/**
 * Decide which story files a pull request must run: those whose code differs between two commits.
 *
 * esbuild bundles every story file of both commits from the workspace sources (npm packages stay
 * external, the lockfile covers them) and a story runs when its two bundles differ. The bundler
 * does the import graph: it follows barrels to the modules a story uses, and drops types, comments
 * and exports nothing uses. What it cannot see, or what every story loads, runs everything.
 *
 * Prints `{ mode, filters, parts, reason }`:
 *   - `full`  run every story, `filtered` run the story files in `filters`, `none` run nothing;
 *   - `parts` how many jobs share the work (vitest --shard).
 *
 * Usage:
 *   node tools/ci-storybook-scope.mjs <base-ref> <head-ref>
 *   node tools/ci-storybook-scope.mjs --self-test
 */

// Decides how the stories are built or run, outside their import graph: run everything.
const FULL_PATTERNS = [
  /^tools\/storybook\//,
  /^pnpm-(lock|workspace)\.yaml$/,
  // The jobs use the built packages. The build of Nevo UI also reads some of its styles by path.
  /^packages\/[^/]+\/(package|tsconfig[\w.-]*)\.json$/,
  /^packages\/nevo-ui\/((?!src\/)(?!.*\.md$)|.*\.css$)/,
  /^(turbo\.json|tsconfig\.[\w-]+\.json|\.nvmrc)$/,
  /^tools\/(build-package|ci-storybook-scope|ci-package-shards)\.mjs$/,
  /^\.github\/(workflows\/ci\.yml$|actions\/setup\/)/,
];

// Every story runs under the preview (theme, decorators, global styles and the design tokens, which
// the design system generates when it is built): when one of these bundles differs, run everything.
const GLOBAL_ENTRIES = [
  'tools/storybook/.storybook/preview.ts',
  'packages/nevo-ui/scripts/generate-design-tokens.mts',
];

const SOURCES = ['packages', 'examples', 'tools/storybook/.storybook'];
const OUTPUT = 'out';
const STORY = /\.stories\.(?:js|jsx|mjs|ts|tsx)$/;

// Every translated story imports both whole catalogues, so they are compared by message instead.
const CATALOGUES = 'packages/specflow-ui/src/i18n/locales';

// Vite features that load modules esbuild does not follow.
const UNFOLLOWED = /import\.meta\.glob|new URL\([^)]*import\.meta\.url|import\((?!["'])/;

// Measured on a slower `main` run (51791838807), vitest's own work per file included. Most affected
// files of SpecFlow UI mount the whole application (about 10 s each), the others take about 4 s.
const NEVO_UI_FILE_SECONDS = 1.2;
const STORY_FILE_SECONDS = 10;
const PART_SECONDS = 200;

/** `checkout('base' | 'head')` gives the directory with the sources of that commit. */
async function storybookScope(changed, checkout) {
  const everything = (reason) => ({
    mode: 'full',
    filters: [],
    parts: packageShards['nevo-repo-storybook'].parts,
    reason,
  });
  const configuration = changed.find((file) => FULL_PATTERNS.some((p) => p.test(file)));
  if (configuration) {
    return everything(`${configuration} can affect every story`);
  }

  if (!changed.some((file) => SOURCES.some((source) => file.startsWith(`${source}/`)))) {
    return { mode: 'none', filters: [], parts: 0, reason: 'no source of a story changed' };
  }

  const roots = { base: checkout('base'), head: checkout('head') };
  let base;
  let head;
  try {
    base = await bundleStories(roots.base);
    head = await bundleStories(roots.head);
  } catch (error) {
    return everything(`the stories cannot be compared: ${error.message}`);
  }

  const differs = (entry) => head.get(entry).hash !== base.get(entry)?.hash;
  const globalEntry = GLOBAL_ENTRIES.find(differs);
  if (globalEntry) {
    return everything(`what ${globalEntry} loads changed`);
  }

  const messages = changedMessages(readMessages(roots.base), readMessages(roots.head));
  const usesChangedMessage = (story) => {
    const names = messageNames(head.get(story).code);

    return messages.some((key) => usesMessage(names, key));
  };

  const stories = [...head.keys()].filter((entry) => STORY.test(entry));
  const filters = stories
    .filter((story) => differs(story) || (messages.length > 0 && usesChangedMessage(story)))
    .sort();
  if (filters.length === 0) {
    return { mode: 'none', filters, parts: 0, reason: 'the code of every story is unchanged' };
  }

  return {
    mode: 'filtered',
    filters,
    parts: partsOf(filters),
    reason: `${filters.length} of ${stories.length} story files differ`,
  };
}

function partsOf(stories) {
  const nevoUi = stories.filter((story) => story.startsWith('packages/nevo-ui/')).length;
  const seconds = nevoUi * NEVO_UI_FILE_SECONDS + (stories.length - nevoUi) * STORY_FILE_SECONDS;

  return Math.min(Math.ceil(seconds / PART_SECONDS), packageShards['nevo-repo-storybook'].parts);
}

/** The bundle of every story and global entry of a source tree: its code and a hash of its files. */
async function bundleStories(root) {
  const stories = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map((file) => file.split(sep).join('/'))
    .filter((file) => STORY.test(file));
  const entries = [...stories, ...GLOBAL_ENTRIES];
  const { metafile, outputFiles } = await build({
    absWorkingDir: root,
    entryPoints: entries,
    outdir: OUTPUT,
    outbase: root,
    write: false,
    metafile: true,
    bundle: true,
    alias: workspaceSources(root),
    packages: 'external',
    format: 'esm',
    target: 'esnext',
    jsx: 'automatic',
    tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
    minifyWhitespace: true,
    legalComments: 'none',
    assetNames: '[hash]',
    loader: { '.svg': 'file', '.jpg': 'file', '.png': 'file', '.zip': 'file', '.woff2': 'file' },
    logLevel: 'silent',
    plugins: [
      {
        name: 'catalogues',
        setup: ({ onLoad }) =>
          onLoad({ filter: new RegExp(CATALOGUES.replaceAll('/', '[\\\\/]')) }, () => ({
            contents: '{}',
            loader: 'json',
          })),
      },
    ],
  });

  const workspacePackage = new RegExp(
    `^(${workspacePackages(root)
      .map(({ name }) => name)
      .join('|')})(/|$)`,
  );
  const unresolved = Object.values(metafile.inputs)
    .flatMap(({ imports }) => imports)
    .find(({ external, path }) => external && workspacePackage.test(path));
  if (unresolved) {
    throw new Error(`no source for ${unresolved.path}`);
  }

  // A story has a .js file and, when it imports styles, a .css one. The rest are assets, whose
  // names in the code carry their hash.
  const files = new Map(
    outputFiles.map((file) => [relative(root, file.path).split(sep).join('/'), file]),
  );

  return new Map(
    entries.map((entry) => {
      const output = `${OUTPUT}/${entry.replace(/\.\w+$/, '')}`;
      const code = files.get(`${output}.js`);
      const unfollowed = STORY.test(entry) && UNFOLLOWED.exec(code.text);
      if (unfollowed) {
        throw new Error(`${entry} loads modules with ${unfollowed[0]}`);
      }

      return [entry, { code: code.text, hash: `${code.hash} ${files.get(`${output}.css`)?.hash}` }];
    }),
  );
}

function workspacePackages(root) {
  return ['packages', 'examples']
    .flatMap((group) => readdirSync(join(root, group)).map((name) => `${group}/${name}`))
    .filter((directory) => existsSync(join(root, directory, 'package.json')))
    .map((directory) => ({
      directory,
      ...JSON.parse(readFileSync(join(root, directory, 'package.json'), 'utf8')),
    }));
}

/** Every entry point of the workspace packages, from the built file they export to its source. */
function workspaceSources(root) {
  const sources = {};
  for (const { directory, name, exports = {} } of workspacePackages(root)) {
    for (const [subpath, target] of Object.entries(exports)) {
      const file = typeof target === 'string' ? target : (target.import ?? target.default);
      const source = file.replace('./dist/', './src/').replace(/\.js$/, '');
      const found = [
        `${source}.ts`,
        `${source}.tsx`,
        // packages/nevo-ui/vite.config.ts builds styles.css from this file.
        source.replace('/styles.css', '/design-system.css'),
      ].find((path) => existsSync(join(root, directory, path)));
      if (found) {
        sources[name + subpath.slice(1)] = `./${directory}/${found.slice(2)}`;
      }
    }
  }

  return sources;
}

/** Every message of the catalogues, `<locale file>:<key>` to its text. */
function readMessages(root) {
  const messages = new Map();
  const add = (value, locale, key) => {
    if (typeof value === 'object' && value !== null) {
      for (const [name, nested] of Object.entries(value)) {
        add(nested, locale, key ? `${key}.${name}` : name);
      }
    } else {
      messages.set(`${locale}:${key}`, value);
    }
  };

  const directory = join(root, CATALOGUES);
  for (const locale of existsSync(directory) ? readdirSync(directory) : []) {
    add(JSON.parse(readFileSync(join(directory, locale), 'utf8')), locale, '');
  }

  return messages;
}

function changedMessages(base, head) {
  const changed = [...new Set([...base.keys(), ...head.keys()])].filter(
    (id) => base.get(id) !== head.get(id),
  );

  return [...new Set(changed.map((id) => id.slice(id.indexOf(':') + 1)))];
}

/**
 * The dotted names a bundle has in its string literals, which is how the code names messages (the
 * catalogue test in packages/specflow-ui/src/i18n keeps it so): whole keys, and the beginnings of
 * keys built at run time. A beginning ends with a dot; a whole name can also be one.
 */
function messageNames(code) {
  const names = new Set();
  for (const [, name, end] of code.matchAll(/(?<=["'`])([\w-]+(?:\.[\w-]+)*\.?)(["'`]|\$\{)/g)) {
    if (end !== '${' && name.includes('.')) {
      names.add(name);
      names.add(name.endsWith('.') ? name : `${name}.`);
    } else if (name.includes('.')) {
      names.add(name.slice(0, name.lastIndexOf('.') + 1));
    }
  }

  return names;
}

function usesMessage(names, key) {
  // i18next adds `_one`, `_other`, ... to the key the code names.
  if (names.has(key) || names.has(key.replace(/_[a-z]+$/, ''))) {
    return true;
  }

  return [...key.matchAll(/\./g)].some(({ index }) => names.has(key.slice(0, index + 1)));
}

/** Writes the files of a commit the stories are bundled from to a new directory. */
function extract(repository, ref, directory) {
  mkdirSync(directory);
  execFileSync('tar', ['-xf', '-'], {
    cwd: directory,
    input: execFileSync('git', ['archive', '--format=tar', ref, '--', ...SOURCES], {
      cwd: repository,
      maxBuffer: 512 * 1024 * 1024,
    }),
  });

  return directory;
}

/** A small repository with a barrel, a shared component, a type, styles, an asset and messages. */
const FIXTURE = {
  'tools/storybook/.storybook/preview.ts': `import { Theme } from '@nevo/ui'; import './preview.css'; export default Theme;`,
  'tools/storybook/.storybook/preview.css': `@import '@nevo/ui/styles.css';`,
  'packages/nevo-ui/package.json': JSON.stringify({
    name: '@nevo/ui',
    sideEffects: ['**/*.css'],
    exports: { '.': { import: './dist/index.js' }, './styles.css': './dist/styles.css' },
  }),
  'packages/nevo-ui/scripts/generate-design-tokens.mts': `import { tokens } from '../src/tokens'; console.log(tokens);`,
  'packages/nevo-ui/src/tokens.ts': `export const tokens = ['a'];`,
  'packages/nevo-ui/src/design-system.css': `@import './button.css';`,
  'packages/nevo-ui/src/button.css': `.button { color: red; }`,
  'packages/nevo-ui/src/index.ts': `export * from './button'; export * from './menu'; export { Theme } from './theme';`,
  'packages/nevo-ui/src/theme.ts': `export const Theme = 'dark';`,
  'packages/nevo-ui/src/button.tsx': `import type { Size } from './size'; export const Button = (p: { size: Size }) => <b>{p.size}</b>;`,
  'packages/nevo-ui/src/button.stories.tsx': `import { Button } from './button'; export const Default = <Button size="s" />;`,
  'packages/nevo-ui/src/size.ts': `export type Size = 's' | 'm';`,
  'packages/nevo-ui/src/menu.tsx': `export const Menu = () => <ul />;`,
  'packages/nevo-ui/src/menu.stories.tsx': `import { Menu } from './menu'; export const Default = <Menu />;`,
  'packages/contracts/package.json': JSON.stringify({
    name: '@nevo/contracts',
    exports: { '.': { default: './dist/index.js' } },
  }),
  'packages/contracts/src/index.ts': `export const limit = 1;`,
  'packages/runtime/src/server.ts': `export const port = 1;`,
  'packages/specflow-ui/src/i18n/i18n.ts': `import en from './locales/en.json'; export const t = (key: string) => (en as any)[key];`,
  'packages/specflow-ui/src/i18n/locales/en.json': JSON.stringify({
    notes: { title: 'Notes', kind: { bug: 'Bug' }, count_one: 'One' },
    git: { title: 'Git', update: { done: 'Done' } },
  }),
  'packages/specflow-ui/src/notes/index.ts': `export { Notes } from './Notes';`,
  'packages/specflow-ui/src/notes/Notes.tsx': `import { Button } from '@nevo/ui'; import { t } from '../i18n/i18n'; import icon from './icon.svg?url';
    export const Notes = ({ kind }: { kind: string }) => <div>{icon}<Button size="s" />{t('notes.title')}{t('notes.count')}{t(\`notes.kind.\${kind}\`)}</div>;`,
  'packages/specflow-ui/src/notes/icon.svg': '<svg/>',
  'packages/specflow-ui/src/notes/Notes.stories.tsx': `import { Notes } from '.'; export const Default = <Notes kind="bug" />;`,
  'packages/specflow-ui/src/git/Git.tsx': `import { limit } from '@nevo/contracts'; import { t } from '../i18n/i18n'; import './git.css';
    const words = 'git.update'; export const Git = () => <p>{limit}{t('git.title')}{t(\`\${words}.done\`)}</p>;`,
  'packages/specflow-ui/src/git/git.css': `.git { margin: 0; }`,
  'packages/specflow-ui/src/git/Git.stories.tsx': `import { Git } from './Git'; export const Default = <Git />;`,
  'examples/crm/src/Crm.stories.tsx': `import { Menu } from '@nevo/ui'; export const Default = <Menu />;`,
};

async function selfTest() {
  const [button, menu] = ['button', 'menu'].map((n) => `packages/nevo-ui/src/${n}.stories.tsx`);
  const [notes, git] = ['notes/Notes', 'git/Git'].map(
    (name) => `packages/specflow-ui/src/${name}.stories.tsx`,
  );
  const crm = 'examples/crm/src/Crm.stories.tsx';
  const ui = 'packages/nevo-ui/src';
  const app = 'packages/specflow-ui/src';
  const locale = `${app}/i18n/locales/en.json`;
  const replace = (file, from, to) => {
    assert.ok(FIXTURE[file].includes(from), `${file} has ${from}`);

    return { [file]: FIXTURE[file].replace(from, to) };
  };

  // [what changes, the changed files (null deletes one), the stories that must run or 'full']
  const cases = [
    ['nothing', {}, []],
    ['documentation', { 'docs/a.md': 'x', [`${ui}/README.md`]: 'x' }, []],
    ['a Runtime source', { 'packages/runtime/src/server.ts': 'export const port = 2;' }, []],
    ['a component behind a barrel', replace(`${ui}/menu.tsx`, 'ul', 'ol'), [crm, menu]],
    [
      'a component features share',
      replace(`${ui}/button.tsx`, '<b>', '<b id="x">'),
      [button, notes],
    ],
    ['a type', replace(`${ui}/size.ts`, "'m'", "'l'"), []],
    ['a comment', { [`${ui}/menu.tsx`]: `// new\n${FIXTURE[`${ui}/menu.tsx`]}` }, []],
    [
      'a new export of the barrel',
      { [`${ui}/index.ts`]: `${FIXTURE[`${ui}/index.ts`]} export const x = 1;` },
      [],
    ],
    [
      'the barrel names another module',
      {
        [`${ui}/index.ts`]: `export * from './button'; export { Theme } from './theme'; export const Menu = 'ol';`,
      },
      [crm],
    ],
    [
      'a deleted module with a file in its place',
      {
        [`${ui}/menu.tsx`]: null,
        [`${ui}/menu/index.tsx`]: 'export const Menu = () => <ol />;',
      },
      [crm, menu],
    ],
    ['a contract', { 'packages/contracts/src/index.ts': 'export const limit = 2;' }, [git]],
    ['a feature style', replace(`${app}/git/git.css`, '0', '1px'), [git]],
    ['an asset', { [`${app}/notes/icon.svg`]: '<svg id="x"/>' }, [notes]],
    ['a story', replace(git, '<Git />', '<Git key="x" />'), [git]],
    ['a message', replace(locale, '"Notes"', '"All notes"'), [notes]],
    ['a plural message', replace(locale, '"One"', '"Just one"'), [notes]],
    ['a message with a built key', replace(locale, '"Bug"', '"Defect"'), [notes]],
    ['a message under a named group', replace(locale, '"Done"', '"Ready"'), [git]],
    ['a message nothing uses', replace(locale, '"git":{', '"git":{"unused":"x",'), []],
    ['a component style', replace(`${ui}/button.css`, 'red', 'blue'), 'full'],
    ['what the preview loads', replace(`${ui}/theme.ts`, 'dark', 'light'), 'full'],
    ['the source of the tokens', replace(`${ui}/tokens.ts`, "'a'", "'b'"), 'full'],
    ['a style the design system build reads by path', { [`${ui}/fonts.css`]: 'x' }, 'full'],
    ['a package manifest', { 'packages/contracts/package.json': '{}' }, 'full'],
    ['a package tsconfig', { 'packages/contracts/tsconfig.build.json': '{}' }, 'full'],
    ['the design system build', { 'packages/nevo-ui/vite.config.ts': 'x' }, 'full'],
    ['the lockfile', { 'pnpm-lock.yaml': 'x' }, 'full'],
    ['Storybook itself', { 'tools/storybook/vitest.config.ts': 'x' }, 'full'],
    ['a missing module', replace(`${app}/git/Git.tsx`, './git.css', './none.css'), 'full'],
    [
      'a missing package export',
      replace(`${app}/git/Git.tsx`, '@nevo/contracts', '@nevo/ui/x'),
      'full',
    ],
    ['a glob import', replace(git, 'export', "import.meta.glob('./*'); export"), 'full'],
  ];

  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'storybook-scope-')));
  const write = (name, files) => {
    for (const [file, content] of Object.entries(files)) {
      if (content !== null) {
        mkdirSync(dirname(join(directory, name, file)), { recursive: true });
        writeFileSync(join(directory, name, file), content);
      }
    }

    return join(directory, name);
  };

  try {
    const base = write('base', FIXTURE);
    for (const [index, [change, edits, expected]] of cases.entries()) {
      const head = write(`head-${index}`, { ...FIXTURE, ...edits });
      const scope = await storybookScope(Object.keys(edits), (side) => ({ base, head })[side]);
      assert.deepEqual(scope.mode === 'full' ? 'full' : scope.filters, expected, change);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }

  const files = (count) => Array.from({ length: count }, (_, n) => `packages/specflow-ui/${n}`);
  assert.deepEqual(
    [1, 20, 21, 41].map((count) => partsOf(files(count))),
    [1, 1, 2, 3],
  );
  console.log(`ci-storybook-scope self-test passed (${cases.length} changes)`);
}

if (process.argv[2] === '--self-test') {
  await selfTest();
} else if (process.argv.length === 4) {
  const [base, head] = process.argv.slice(2);
  const repository = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const changed = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', base, head], {
    cwd: repository,
    encoding: 'utf8',
  });
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'storybook-scope-')));
  try {
    const scope = await storybookScope(changed.split('\0').filter(Boolean), (side) =>
      extract(repository, { base, head }[side], join(directory, side)),
    );
    process.stdout.write(`${JSON.stringify(scope)}\n`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
} else {
  throw new Error('Usage: ci-storybook-scope.mjs <base-ref> <head-ref> | --self-test');
}
