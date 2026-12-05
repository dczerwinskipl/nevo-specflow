import { afterEach, expect, it, vi } from 'vitest';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writableProject } from '../../../packages/specflow-engine/test/support/document-writes';
import { removeTrackedRoots } from '../../../packages/specflow-engine/test/support/documents-fixture';
import { git } from '../../../packages/specflow-engine/test/support/git-project';
import { holdsProjectControlLock } from '../../../packages/specflow-engine/src/project/control-lock';
import { applyDocumentChange } from '../../../packages/specflow-engine/src/specs/documents/api';
import { readSpecificationDocumentTree } from '../../../packages/specflow-engine/src/specs/documents/tree-reader';
import { flushDocumentCommits } from '../../../packages/specflow-engine/src/specs/documents/queue/flush';

// Read-only profiling wrappers. Native filesystem/Git/crypto effects still execute.
const probe = vi.hoisted(() => ({ active: null, underLock: () => false }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original();

  return {
    ...fs,
    readdir: async (...args) => {
      if (probe.active) {
        const key = String(args[0]);
        probe.active.scans[key] = (probe.active.scans[key] ?? 0) + 1;
      }

      return fs.readdir(...args);
    },
    open: async (...args) => {
      const handle = await fs.open(...args);
      let counted = false;

      return new Proxy(handle, {
        get(target, key) {
          if (key === 'read') {
            return async (...readArgs) => {
              const result = await target.read(...readArgs);
              const m = probe.active;
              if (m && result.bytesRead > 0) {
                const path = String(args[0]);
                const row = (m.reads[path] ??= { opens: 0, bytes: 0, lockedBytes: 0 });
                if (!counted) {
                  row.opens++;
                  counted = true;
                }

                row.bytes += result.bytesRead;
                if (probe.underLock()) {
                  row.lockedBytes += result.bytesRead;
                }
              }

              return result;
            };
          }

          const value = Reflect.get(target, key, target);

          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    },
  };
});
vi.mock('node:crypto', async (original) => {
  const crypto = await original();

  return {
    ...crypto,
    createHash: (...args) => {
      const hash = crypto.createHash(...args);
      const update = hash.update.bind(hash);
      hash.update = (data, ...rest) => {
        if (probe.active) {
          const bytes = typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength;
          probe.active.hashBytes += bytes;
          if (probe.underLock()) {
            probe.active.lockedHashBytes += bytes;
          }
        }

        return update(data, ...rest);
      };

      return hash;
    },
  };
});
afterEach(removeTrackedRoots);
const fresh = () => ({
  reads: {},
  scans: {},
  git: [],
  locks: [],
  hashBytes: 0,
  lockedHashBytes: 0,
});
async function measure(run) {
  const m = fresh();
  probe.active = m;
  const start = performance.now();
  try {
    await run();

    return { ...m, totalMs: performance.now() - start };
  } finally {
    probe.active = null;
  }
}

it('profiles actual authoring admission, acknowledgement and automatic commit separately', async () => {
  const results = [];
  const lock = (m) => probe.active?.locks.push(m);
  const gitProcess = (m) => probe.active?.git.push(m);
  subscribe('nevo.specflow.engine.control-lock', lock);
  subscribe('nevo.specflow.engine.git-process', gitProcess);
  try {
    for (const mode of ['off', 'manual', 'auto']) {
      for (const bytes of [8192, 8 * 1024 * 1024]) {
        const project = await writableProject({
          git: mode !== 'off',
          notes: 100,
          autoCommit: mode === 'auto' ? 'enabled' : 'default',
        });
        await writeFile(join(project.dir, 'notes-1.md'), Buffer.alloc(bytes, 97));
        if (mode !== 'off') {
          git(project.root, 'add', 'specs');
          git(project.root, 'commit', '-qm', 'large target fixture');
        }

        probe.underLock = () => holdsProjectControlLock(project.engine.context);
        for (let repetition = 0; repetition < 3; repetition++) {
          for (const state of ['ready', 'draft']) {
            const tree = await readSpecificationDocumentTree(project.engine, project.specId);
            const doc = tree.documents.find((d) => d.id === 'notes-1');
            const operationId = randomUUID();
            const acknowledgement = await measure(async () => {
              const result = await applyDocumentChange(
                project.engine,
                project.specId,
                operationId,
                {
                  action: 'authoring',
                  documentId: doc.id,
                  state,
                  expectedRevision: doc.revision,
                  expectedAuthoringRevision: doc.authoring.revision,
                },
              );
              expect(result.documents[0].id).toBe(doc.id);
            });
            const commit =
              mode === 'auto'
                ? await measure(() =>
                    flushDocumentCommits(project.engine, {
                      workspaceId: project.workspaceId,
                      root: project.root,
                    }),
                  )
                : null;
            results.push({
              mode,
              bytes,
              documents: 101,
              repetition,
              state,
              acknowledgement,
              commit,
            });
          }
        }
      }
    }

    const output = processEnvOutput();
    const report = JSON.stringify(
      {
        platform: process.platform,
        node: process.version,
        note: 'Engine API latency through durable acknowledgement; automatic Git flush measured separately; preparatory tree reads and fixture construction excluded. readdir counts are grouped by path, read byte counts include only FileHandle.read streams, hashBytes includes all createHash updates (documents and metadata).',
        results,
      },
      null,
      2,
    );
    await writeFile(output, report);
    if (globalThis.process.env.NEVO_AUTHORING_COST_STDOUT === '1') {
      console.log('AUTHORING_COST_JSON', report);
    }

    console.log('AUTHORING_COST_REPORT', output);
  } finally {
    unsubscribe('nevo.specflow.engine.control-lock', lock);
    unsubscribe('nevo.specflow.engine.git-process', gitProcess);
  }
});
function processEnvOutput() {
  return globalThis.process.env.NEVO_AUTHORING_COST_OUTPUT ?? '/tmp/authoring-cost.json';
}
