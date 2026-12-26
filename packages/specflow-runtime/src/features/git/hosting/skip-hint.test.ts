import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { changesOnlyRecords } from '@nevo/specflow-engine';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { HostedCheck, HostedDetails } from './port';
import { findSkipHint } from './skip-hint';

vi.mock('@nevo/specflow-engine', () => ({ changesOnlyRecords: vi.fn() }));

const NOW = Date.parse('2026-12-26T12:00:00Z');
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'specflow-hint-'));
  await mkdir(join(root, '.github/workflows'), { recursive: true });
  await write('ci.yml', 'on: pull_request\njobs: { test: { run: vitest test/specs/a.ts } }');
  await write('docs.yml', "on: { pull_request: { paths-ignore: ['specs/**'] } }");
  vi.mocked(changesOnlyRecords).mockResolvedValue(true);
});

afterEach(async () => {
  vi.resetAllMocks();
  await rm(root, { recursive: true, force: true });
});

const write = (name: string, text: string) =>
  writeFile(join(root, '.github/workflows', name), text);

const ran = (definition: string, minutes: number, required = false): HostedCheck => ({
  id: definition,
  name: definition,
  definition,
  required,
  state: 'passed',
  startedAt: '2026-12-26T10:00:00.000Z',
  endedAt: new Date(Date.parse('2026-12-26T10:00:00Z') + minutes * 60_000).toISOString(),
});

function hintOf(checks: readonly HostedCheck[], result: 'passed' | 'running' = 'passed') {
  const details = {
    change: { headCommit: 'head', baseCommit: 'base', ci: { result } },
    checks,
  } as unknown as HostedDetails;

  return findSkipHint(root, details, NOW);
}

const CI = '.github/workflows/ci.yml';

it('names the workflow that ran for minutes for records alone', async () => {
  expect(await hintOf([ran(CI, 13, true), ran('.github/workflows/docs.yml', 30)])).toEqual({
    workflow: 'ci.yml',
    seconds: 780,
    required: true,
  });
  expect(changesOnlyRecords).toHaveBeenCalledExactlyOnceWith(root, 'base', 'head');
});

it('says nothing about other changes, a short run, or CI that still runs', async () => {
  expect(await hintOf([ran(CI, 1)])).toBeUndefined();
  expect(await hintOf([ran(CI, 13)], 'running')).toBeUndefined();
  expect(changesOnlyRecords).not.toHaveBeenCalled();

  vi.mocked(changesOnlyRecords).mockResolvedValueOnce(false);
  expect(await hintOf([ran(CI, 13)])).toBeUndefined();
  vi.mocked(changesOnlyRecords).mockRejectedValueOnce(new Error('no Git'));
  expect(await hintOf([ran(CI, 13)])).toBeUndefined();
});

it.each(['.github/workflows/../../secret.yml', 'ci.yml', '.github/workflows/missing.yml'])(
  'reads no other file: %s',
  async (definition) => {
    await writeFile(join(root, 'secret.yml'), 'x');
    await writeFile(join(root, 'ci.yml'), 'x');

    expect(await hintOf([ran(definition, 13)])).toBeUndefined();
  },
);
