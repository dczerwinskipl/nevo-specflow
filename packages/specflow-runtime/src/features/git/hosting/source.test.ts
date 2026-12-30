import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';

import {
  BranchRemoteError,
  NewChangeRequestError,
  publishChangeRequestBranch,
  pushBranch,
  type BranchPushResult,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HostingReads } from './reads';
import { createEngineChangeRequestSource } from './source';

const { expire } = vi.hoisted(() => ({ expire: vi.fn() }));

vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  publishChangeRequestBranch: vi.fn(),
  pushBranch: vi.fn(),
}));
vi.mock('./reads', () => ({
  createHostingReads: () => ({ expire }) as Partial<HostingReads>,
}));

const seen = { specId: 'spec', branch: 'feature/a', head: 'a'.repeat(40), merged: [] };
const source = createEngineChangeRequestSource({} as SpecFlowEngine);

afterEach(() => {
  vi.resetAllMocks();
});

describe.each([
  ['a push', pushBranch, () => source.push(seen)],
  [
    'the push for a new change request',
    publishChangeRequestBranch,
    () => source.publish({ ...seen, base: 'main', push: 'commits' }),
  ],
] as const)('%s', (_name, engine, push) => {
  const answers = (pushed: boolean) =>
    vi.mocked(engine).mockResolvedValue({ pushed } as BranchPushResult);

  it.each([
    [true, 1],
    [false, 0],
  ])('that sent commits (%s) makes what the host said old', async (pushed, times) => {
    answers(pushed);

    expect(await push()).toEqual({ pushed });
    expect(expire).toHaveBeenCalledTimes(times);
  });

  it.each([
    ['may have arrived', new BranchRemoteError('PUSH_FAILED', 'No answer.'), 1],
    ['ended in another error', new Error('Git stopped.'), 1],
    ['was refused', new BranchRemoteError('PUSH_REFUSED', 'The hook failed.'), 0],
    ['was not started', new NewChangeRequestError('CHANGE_REQUEST_STALE', 'Changed.'), 0],
  ])('that %s is still that error', async (_outcome, error, times) => {
    vi.mocked(engine).mockRejectedValue(error);

    await expect(push()).rejects.toBe(error);
    expect(expire).toHaveBeenCalledTimes(times);
  });

  it('is done also when the answers cannot be expired', async () => {
    expire.mockImplementation(() => {
      throw new Error('broken');
    });
    answers(true);

    expect(await push()).toEqual({ pushed: true });
  });
});

it('tells when the push for a new change request starts', async () => {
  vi.mocked(publishChangeRequestBranch).mockImplementation((_engine, _publication, onPush) => {
    onPush?.();

    return Promise.resolve({ pushed: true });
  });
  const onPush = vi.fn();

  await source.publish({ ...seen, base: 'main', push: 'commits' }, onPush);
  expect(onPush).toHaveBeenCalledOnce();
});

describe('a Specification', () => {
  let stateRoot: string;
  beforeEach(async () => {
    stateRoot = await realpath(await mkdtemp(join(tmpdir(), 'being-closed-')));
  });
  afterEach(() => rm(stateRoot, { recursive: true, force: true }));

  /** Written by real Closes, one of each stage. */
  const journalIn = async (stage: string) => {
    const recorded = await readFile(
      new URL(
        '../../../../../specflow-engine/src/specs/lifecycle/journal/earlier-journals.ndjson',
        import.meta.url,
      ),
      'utf8',
    );
    const line = recorded.split('\n').find((each) => each.includes(`"stage":"${stage}"`))!;

    return (
      JSON.parse(line, (_key, value: unknown) =>
        typeof value === 'string' && value.startsWith('<home>')
          ? stateRoot + value.slice('<home>'.length).replaceAll('/', sep)
          : value,
      ) as { readonly journal: { readonly plan: Record<'specId' | 'operationId', string> } }
    ).journal;
  };

  it('is being closed until the Close is cancelled or over, and not known to be by a damaged journal', async () => {
    const directory = join(stateRoot, 'engine', 'operations', 'close');
    await mkdir(directory, { recursive: true });
    const closings = createEngineChangeRequestSource({
      context: {
        project: {
          projectId: '11111111-1111-4111-8111-111111111111',
          gitInstanceId: '22222222-2222-4222-8222-222222222222',
          homeRoot: stateRoot,
          stateRoot,
        },
      },
    } as SpecFlowEngine);
    /** Whether it is, by its own journal and then beside the damaged one of another Close. */
    const isBeingClosed = async (stage: string) => {
      const journal = await journalIn(stage);
      const { specId, operationId } = journal.plan;
      const own = join(directory, `${operationId}.json`);
      const damaged = join(directory, '00000000-0000-4000-8000-00000000000d.json');
      await writeFile(own, JSON.stringify(journal));
      const alone = await closings.isBeingClosed(specId);
      await writeFile(damaged, '{');
      const beside = await closings.isBeingClosed(specId);
      await rm(damaged);
      // As a cancel does.
      await rm(own);

      return [alone, beside, await closings.isBeingClosed(specId)];
    };

    expect(await isBeingClosed('reserved')).toEqual([true, false, false]);
    // `archived-not-merged`.
    expect(await isBeingClosed('archived-linked-awaiting-integration')).toEqual([
      false,
      false,
      false,
    ]);
  });
});
