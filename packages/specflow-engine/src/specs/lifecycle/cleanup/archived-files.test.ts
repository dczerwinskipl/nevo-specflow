import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { sha256Hex } from '../../../hash';
import { notArchived } from './archived-files';

const FOLDER = 'specs/active/checkout';
const SPEC = `${FOLDER}/spec.md`;
const NOTES = `${FOLDER}/.execution/notes.yaml`;

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'specflow-archived-files-'));
  await mkdir(join(root, FOLDER, '.execution'), { recursive: true });
});

afterEach(() => rm(root, { recursive: true, force: true }));

const recorded = (relativePath: string, content: string) => ({
  relativePath,
  sha256: sha256Hex(content),
  size: content.length,
});

const left = (changed: readonly string[]) =>
  notArchived(root, changed, 'checkout', {
    activeFiles: [recorded(SPEC, 'spec'), recorded(NOTES, 'notes')],
  });

it('lets go of a file that is in the archive as it is on disk', async () => {
  await writeFile(join(root, NOTES), 'notes');

  expect(await left([NOTES])).toEqual([]);
});

it('keeps a file of the Specification that was written after it was archived', async () => {
  await writeFile(join(root, NOTES), 'notes and more');

  expect(await left([NOTES])).toEqual([NOTES]);
});

it('keeps a file that the archive never had', async () => {
  await writeFile(join(root, FOLDER, 'new.md'), 'new');
  await writeFile(join(root, 'code.ts'), 'code');

  expect(await left([`${FOLDER}/new.md`, 'code.ts'])).toEqual([`${FOLDER}/new.md`, 'code.ts']);
});

it('keeps the removal of a file that the archive has, and not of one that was gone before', async () => {
  expect(await left([SPEC, `${FOLDER}/gone.md`])).toEqual([SPEC]);
});

it('keeps what is no plain file', async () => {
  await mkdir(join(root, SPEC));

  expect(await left([SPEC])).toEqual([SPEC]);
});

it('does not take a file of a Specification with a longer name for its own', async () => {
  await mkdir(join(root, 'specs/active/checkout-2'), { recursive: true });
  const other = 'specs/active/checkout-2/gone.md';

  expect(await left([other])).toEqual([other]);
});
