// Integration (real project, real Git): an agent attempt that is open while its project is converted to
// history files (`tools/migrations/split-run-history.mjs`) is finished and committed afterwards.
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, it } from 'vitest';
import { stringify } from 'yaml';

import { sha256Hex } from '../../src/hash';
import { readLedgerRecord, withLedgerLock, writeLedgerRecord } from '../../src/specs/durable';
import { migrateRunHistory } from '../../src/workflow/state/migration/split-run-history';
import { agentAttemptBindingOf } from '../../src/workflow/state/model';
import { readSpecificationRun } from '../../src/workflow/state/run-files.test-support';
import {
  agentAttempt,
  attemptCommits,
  autoCommitDocuments,
  dirty,
  engine,
  filesOf,
  newSpecification,
  ownerStep,
  root,
  saveDocument,
  useAttemptProject,
} from '../support/agent-attempt-project';
import { commitStaged, git } from '../support/git-project';

useAttemptProject('specflow-split-history-');

it('finishes an agent attempt that was open during the conversion', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Converted attempt');
  await ownerStep(spec);
  const directory = join(root, spec.directory);
  const statePath = `${spec.directory}/.execution/specification.yaml`;
  const overview = `${spec.directory}/overview.md`;
  const commit = (message: string) => {
    git(root, 'add', '-A');
    commitStaged(root, message);
  };

  const attempt = await agentAttempt(spec, {
    step: 'specification',
    archetype: 'spec-writer',
    work: async (owned) => {
      // The state as the previous version stored and recorded it, committed for the conversion.
      // It knew neither the definition of the run nor what an attempt worked with.
      const { run, ...owner } = await readSpecificationRun(directory);
      const { definition: _definition, ...stored } = run;
      const previous = stringify(
        {
          version: 3,
          ...owner,
          run: {
            ...stored,
            attempts: stored.attempts.map((entry) => {
              const { configuration: _configuration, ...binding } =
                agentAttemptBindingOf(entry) ?? {};

              return entry.hostData === undefined ? entry : { ...entry, hostData: binding };
            }),
          },
        },
        { lineWidth: 0 },
      );
      await writeFile(join(root, statePath), previous);
      await rm(join(directory, '.execution', 'history'), { recursive: true });
      await withLedgerLock(engine.context, async () => {
        const record = await readLedgerRecord(engine.context, engine.workspace.workspaceId, {
          kind: 'specification',
          id: spec.specId,
        });
        if (record !== undefined) {
          await writeLedgerRecord(engine.context, {
            ...record,
            entries: record.entries
              .filter((entry) => !entry.path.startsWith(`${spec.directory}/.execution/history/`))
              .map((entry) =>
                entry.path === statePath ? { ...entry, postSha256: sha256Hex(previous) } : entry,
              ),
          });
        }
      });
      commit('previous version');

      expect(await migrateRunHistory({ directory: root, write: true })).toMatchObject({
        refusals: [],
        specifications: [{ format: 'converted', entries: 1, activeAttempts: 1 }],
      });
      commit('convert the run history');
      await saveDocument(spec, 'overview', overview, '# By the agent\n', owned);
    },
  });

  expect(await attempt.finalize(attempt.agent)).toMatchObject({
    kind: 'finished',
    postActions: [{ action: 'attempt-commit', status: 'completed' }],
  });
  const [sha, ...others] = attemptCommits(attempt.attemptId);
  expect(others).toEqual([]);
  // The finish is the next change of the run, so it also takes the definition (ADR 0041, point 6).
  const history = `${spec.directory}/.execution/history/specification`;
  expect(filesOf(sha!)).toEqual(
    [overview, statePath, `${history}/000002.yaml`, `${history}/workflow.yaml`].sort(),
  );
  expect(dirty()).toEqual([]);
  expect(await readFile(join(root, statePath), 'utf8')).toContain('version: 5');
}, 600_000);
