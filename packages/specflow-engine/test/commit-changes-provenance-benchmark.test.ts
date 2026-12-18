// Opt-in benchmark of the Changes viewer's provenance check (#429, item 2) on the real Engine: a
// Specification with 60 Tasks, each implemented by one settled agent attempt whose commit changed
// 15 files. It times `isAttemptCommitOf` for the newest and the oldest attempt commit against a
// whole patches batch of 15 files (`readCommitPatches`, provenance included), and the check's parts
// on their own: the workflow snapshot, every attempt journal read one after another (how many,
// and where the match is) and the search of the read journals. Not part of CI: run it with
// `SPECFLOW_COMMIT_CHANGES_BENCH=1 npx vitest run test/commit-changes-provenance-benchmark.test.ts --silent=false`.
// Results: tools/benchmarks/changes-viewer/README.md.
import { describe, expect, it } from 'vitest';

import { openAgentAttempts, readCommitChanges, readCommitPatches } from '../src/testing';
import { attemptCommitOf } from '../src/workflow/agent/context/attempt-commits';
import type { AgentAttemptJournal } from '../src/workflow/agent/journal/model';
import { isAttemptCommitOf } from '../src/workflow/checkout-git/commit-changes/provenance';
import { agentAttemptBindingOf } from '../src/workflow/state/model';
import {
  agentAttempt,
  attemptCommits,
  autoCommitDocuments,
  engine,
  newSpecification,
  ownerStep,
  put,
  useAttemptProject,
} from './support/agent-attempt-project';

const bench = Boolean(process.env.SPECFLOW_COMMIT_CHANGES_BENCH);
if (bench) {
  useAttemptProject('specflow-commit-changes-bench-');
}

// One finish drafts every Task, and its write holds at most DOCUMENT_BATCH_MAX_PATHS (200) paths.
const TASKS = 60;
const FILES = 15;
const id = (index: number) => `t${String(index).padStart(3, '0')}`;
const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

async function measure(read: () => Promise<unknown>): Promise<number> {
  await read();
  await read();
  const times: number[] = [];
  for (let run = 0; run < 10; run += 1) {
    const started = performance.now();
    await read();
    times.push(performance.now() - started);
  }

  return median(times);
}

describe.skipIf(!bench)('provenance of an attempt commit among 60 settled attempts', () => {
  it('times the check for the newest and the oldest commit against a batch', async () => {
    await autoCommitDocuments(false);
    const spec = await newSpecification('Provenance benchmark');
    for (let step = 0; step < 3; step += 1) {
      await ownerStep(spec);
    }

    await ownerStep(spec, {
      tasks: Array.from({ length: TASKS }, (_, index) => ({
        id: id(index),
        title: `Task ${index}`,
        type: 'implementation',
      })),
    });
    await ownerStep(spec, { result: 'pass', feedback: 'Ready.' });

    const shas: string[] = [];
    const settling = performance.now();
    for (let index = 0; index < TASKS; index += 1) {
      const paths = Array.from({ length: FILES }, (_, file) => `src/${id(index)}/f${file}.ts`);
      const attempt = await agentAttempt(spec, {
        subject: { kind: 'task', specId: spec.specId, taskId: id(index) },
        step: 'implement',
        archetype: 'implementer',
        declared: paths,
        work: async () => {
          for (const path of paths) {
            await put(path, `export const value = ${index};\n`);
          }
        },
      });
      expect(await attempt.finalize(attempt.agent)).toMatchObject({ kind: 'finished' });
      const [sha, ...others] = attemptCommits(attempt.attemptId);
      expect(others).toEqual([]);
      shas.push(sha!);
    }

    const settled = performance.now() - settling;
    const dependencies = await openAgentAttempts(engine);
    const split = async (sha: string) => {
      const snapshot = await measure(() => dependencies.workflow.store.read(spec.specId));
      const loaded = await dependencies.workflow.store.read(spec.specId);
      // The order `isAttemptCommitOf` searches in: each run's attempts, newest first.
      const ids = [
        ...(loaded.specification ? [loaded.specification.value.run] : []),
        ...loaded.runs.map((entry) => entry.value.run),
      ].flatMap((run) =>
        [...run.attempts].reverse().flatMap((record) => {
          const binding = agentAttemptBindingOf(record);

          return binding ? [binding.attemptId] : [];
        }),
      );
      const journals: (AgentAttemptJournal | undefined)[] = [];
      const reading = await measure(async () => {
        journals.length = 0;
        for (const attemptId of ids) {
          journals.push(await dependencies.journal.read(attemptId));
        }
      });
      const matches = (journal: AgentAttemptJournal | undefined) => {
        if (journal?.subject.specId !== spec.specId) {
          return false;
        }

        const commit = attemptCommitOf(journal, undefined);

        return commit.state === 'committed' && commit.sha === sha;
      };

      const search = await measure(() => Promise.resolve(journals.some(matches)));

      return {
        snapshot,
        reading,
        search,
        journals: ids.length,
        position: journals.findIndex(matches) + 1,
      };
    };

    const noneHidden = () => Promise.resolve(() => false);
    const time = async (sha: string) => {
      const manifest = await readCommitChanges(engine, dependencies, spec.specId, sha, noneHidden);
      const files = manifest.files
        .filter((file) => file.kind === 'code')
        .slice(0, FILES)
        .map((file) => ({ path: file.path }));
      expect(files).toHaveLength(FILES);
      const provenance = await measure(async () =>
        expect(await isAttemptCommitOf(dependencies, spec.specId, sha)).toBe(true),
      );
      const batch = await measure(() =>
        readCommitPatches(
          engine,
          dependencies,
          spec.specId,
          sha,
          {
            readKey: manifest.readKey,
            files,
          },
          noneHidden,
        ),
      );

      return { provenance, batch, share: provenance / batch, parts: await split(sha) };
    };

    const newest = await time(shas.at(-1)!);
    const oldest = await time(shas[0]!);
    const line = (name: string, result: typeof newest) =>
      `${name}: provenance ${result.provenance.toFixed(1)} ms, batch of ${FILES} ` +
      `${result.batch.toFixed(1)} ms (provenance ${(result.share * 100).toFixed(0)} %); ` +
      `parts: snapshot ${result.parts.snapshot.toFixed(1)} ms, ` +
      `${String(result.parts.journals)} journals one after another ` +
      `${result.parts.reading.toFixed(1)} ms (match at ${String(result.parts.position)}), ` +
      `search ${result.parts.search.toFixed(2)} ms`;
    console.info(
      `${TASKS} settled attempts (${(settled / 1000).toFixed(0)} s to build), median of 10:\n` +
        `${line('newest', newest)}\n${line('oldest', oldest)}`,
    );
  }, 3_600_000);
});
