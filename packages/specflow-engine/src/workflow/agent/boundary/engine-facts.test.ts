import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import type { SpecFlowEngine } from '../../../application';
import { readWorkspaceRegistry } from '../../../project/workspace/registry/registry';
import { listLedgerRecords } from '../../../specs/durable';
import { listUncleanPaths } from '../../../specs/lifecycle/preflight';
import { readProjectGitPolicy } from '../../../version-control/worktrees/config';
import { assertCleanBaseline } from './attribution';
import { engineAttributionFacts } from './engine-facts';

vi.mock('../../../project/workspace/registry/registry');
vi.mock('../../../specs/lifecycle/preflight');
vi.mock('../../../version-control/worktrees/config');
vi.mock(import('../../../specs/documents/write/journal-store'), async (original) => ({
  ...(await original()),
  listDocumentChangeJournals: () => Promise.resolve([]),
}));
vi.mock(import('../../../specs/durable'), async (original) => ({
  ...(await original()),
  listLedgerRecords: vi.fn(),
}));

let root = '';
afterEach(() => rm(root, { recursive: true, force: true }));

const PATH = 'note.yaml';
const CONTENT = 'title: Question\n';

it.each([
  ['a commit ends', [PATH], []],
  ['a write is recorded', [], [PATH]],
])('keeps SpecFlow’s own file its own when %s while Git answers', async (_case, before, after) => {
  root = await mkdtemp(join(tmpdir(), 'engine-facts-'));
  await writeFile(join(root, PATH), CONTENT);
  vi.mocked(readProjectGitPolicy).mockResolvedValue({
    policy: { enabled: true },
  } as unknown as Awaited<ReturnType<typeof readProjectGitPolicy>>);
  vi.mocked(readWorkspaceRegistry).mockResolvedValue({
    workspaces: [{ workspaceId: 'w', root }],
  } as unknown as Awaited<ReturnType<typeof readWorkspaceRegistry>>);
  const ledger = (paths: readonly string[]) =>
    ({
      records: [
        {
          entries: paths.map((path) => ({
            path,
            postSha256: createHash('sha256').update(CONTENT).digest('hex'),
            operationIds: ['operation'],
            operationCount: 1,
          })),
        },
      ],
      unreadable: 0,
      truncated: false,
    }) as unknown as Awaited<ReturnType<typeof listLedgerRecords>>;
  let answered = false;
  vi.mocked(listLedgerRecords).mockImplementation(() =>
    Promise.resolve(ledger(answered ? after : before)),
  );
  vi.mocked(listUncleanPaths).mockImplementation(() => {
    answered = true;

    return Promise.resolve([{ path: PATH, status: '??' }] as unknown as Awaited<
      ReturnType<typeof listUncleanPaths>
    >);
  });
  const engine = {
    context: {
      project: {
        homeRoot: root,
        projectConfigPath: join(root, '.nevo/config.yaml'),
        stateRoot: join(root, '.nevo/local'),
      },
    },
  } as unknown as SpecFlowEngine;

  const facts = await engineAttributionFacts(engine, 'w');
  expect(facts?.paths).toMatchObject([{ path: PATH }]);
  expect(() => assertCleanBaseline(facts!)).not.toThrow();
});
