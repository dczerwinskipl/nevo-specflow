import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { describe, it } from 'vitest';
import {
  bootstrapProjectHome,
  createSpecificationForTesting,
  installProjectDefinitions,
  readProjectBranchHeads,
  readProjectRepository,
} from '../../packages/specflow-engine/src/testing.js';
import {
  createGitTestProject,
  commitStaged,
  git,
} from '../../packages/specflow-engine/test/support/git-project.js';

async function measureScenario(label, fn) {
  const evts = [];
  const listener = (m) => evts.push(m);
  subscribe('nevo.specflow.engine.git-process-end', listener);
  const t0 = performance.now();
  try {
    const res = await fn();
    const wallMs = performance.now() - t0;
    const sumMs = evts.reduce((a, b) => a + b.durationMs, 0);
    const counts = new Map();
    for (const e of evts) {
      const k = e.args[0] === 'worktree' ? `worktree ${e.args[1] ?? ''}` : (e.args[0] ?? '');
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }

    const top = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k, v]) => `${k}:${v}`)
      .join(', ');
    console.log(
      `[SCENARIO] ${label.padEnd(40)} | wall=${wallMs.toFixed(1).padStart(7)}ms | sumGit=${sumMs.toFixed(1).padStart(7)}ms | procs=${String(evts.length).padStart(3)} | top=[${top}]`,
    );

    return { res, count: evts.length, sumMs, wallMs };
  } finally {
    unsubscribe('nevo.specflow.engine.git-process-end', listener);
  }
}

describe('spike scenarios', () => {
  it('measures startup, repository refresh, and parallel requests', async () => {
    const root = await createGitTestProject(
      'specflow-spike-scen-',
      'runtime: {}\ngit:\n  enabled: true\n',
    );
    const roots = [root, root + '-worktrees'];
    try {
      const { res: engine } = await measureScenario('1. Startup (bootstrapProjectHome)', () =>
        bootstrapProjectHome(root),
      );
      await installProjectDefinitions(engine);

      const { res: spec } = await measureScenario('2. Create spec + linked worktree', () =>
        createSpecificationForTesting(engine, {
          operationId: randomUUID(),
          title: 'Spike Scen',
          created: '2026-12-31',
          archetype: { id: 'feature', version: 1 },
          target: { kind: 'new-worktree', baseRef: 'HEAD' },
        }),
      );
      git(spec.workspaceRoot, 'add', '--', 'specs/active/' + spec.slug);
      commitStaged(spec.workspaceRoot, 'commit spec');

      await measureScenario('3. Refresh Repository (single)', async () => {
        await readProjectRepository(engine);
        await readProjectBranchHeads(engine);
      });

      await measureScenario('4. Refresh Repository (3x parallel)', () =>
        Promise.all([
          Promise.all([readProjectRepository(engine), readProjectBranchHeads(engine)]),
          Promise.all([readProjectRepository(engine), readProjectBranchHeads(engine)]),
          Promise.all([readProjectRepository(engine), readProjectBranchHeads(engine)]),
        ]),
      );
    } finally {
      await Promise.all(
        roots.map((r) => rm(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })),
      );
    }
  }, 120000);
});
