import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { isCheckoutRelative } from '../../checkout-paths';
import { checkoutSpelling, fileFact, isEngineStatePath } from './file-fact';

let base: string | undefined;
afterEach(async () => {
  if (base) {
    await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    base = undefined;
  }
});

/** A symlink the platform may refuse (Windows without the privilege): the case is then skipped. */
async function tryLink(target: string, path: string, type: 'file' | 'dir'): Promise<boolean> {
  try {
    await symlink(target, path, type);

    return true;
  } catch {
    return false;
  }
}

describe('checkoutSpelling', () => {
  it('spells a path as the checkout names it, so a letter-case difference shows', async () => {
    base = await mkdtemp(join(tmpdir(), 'agent-context-'));
    await mkdir(join(base, 'Profiles'), { recursive: true });
    await writeFile(join(base, 'Profiles', 'Planner.md'), '# Planner');

    expect(await checkoutSpelling(base, 'Profiles/Planner.md')).toBe('Profiles/Planner.md');
    expect(await checkoutSpelling(base, 'profiles/planner.md')).toBe('Profiles/Planner.md');
    expect(await checkoutSpelling(base, 'Profiles/missing.md')).toBe('Profiles/missing.md');
  });
});

describe('fileFact', () => {
  it('pins a regular file by size and digest and refuses paths that leave the checkout', async () => {
    base = await mkdtemp(join(tmpdir(), 'agent-context-'));
    const root = join(base, 'root');
    await mkdir(join(root, 'src'), { recursive: true });
    await writeFile(join(root, 'src', 'a.ts'), 'abc');
    await writeFile(join(base, 'secret.txt'), 'outside');
    const budget = { remaining: 100 };

    const fact = await fileFact(root, 'src/a.ts', budget);
    expect(fact).toMatchObject({ path: 'src/a.ts', bytes: 3 });
    expect(fact?.sha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(budget.remaining).toBe(97);

    for (const path of ['../secret.txt', '/etc/passwd', 'C:/x', 'src\\a.ts', 'src/../src/a.ts']) {
      expect(isCheckoutRelative(path)).toBe(false);
      expect(await fileFact(root, path, budget)).toBeUndefined();
    }

    expect(await fileFact(root, 'src', budget)).toBeUndefined();
    expect(await fileFact(root, 'src/missing.ts', budget)).toBeUndefined();
    expect(await fileFact(root, 'src/a.ts', { remaining: 2 })).toEqual({
      path: 'src/a.ts',
      bytes: 3,
    });

    if (await tryLink(join(base), join(root, 'out'), 'dir')) {
      expect(await fileFact(root, 'out/secret.txt', budget)).toBeUndefined();
    }

    if (await tryLink(join(base, 'secret.txt'), join(root, 'link.txt'), 'file')) {
      expect(await fileFact(root, 'link.txt', budget)).toBeUndefined();
    }
  });
});

describe('fileFact of a section', () => {
  it('pins the section bytes, so an edit elsewhere in the file keeps its digest', async () => {
    base = await mkdtemp(join(tmpdir(), 'agent-context-'));
    const write = (text: string) => writeFile(join(base!, 'architecture.md'), text);
    const fact = () =>
      fileFact(base!, 'architecture.md', { remaining: 10_000 }, 'policy-resolution');
    const section = '## Policy resolution\nThe effective policy wins.\n';

    await write(`# Architecture\n\n${section}\n## Storage\nFiles.\n`);
    const before = await fact();
    expect(before).toMatchObject({
      path: 'architecture.md',
      bytes: Buffer.byteLength(section),
      section: { id: 'architecture/policy-resolution', startLine: 3, endLine: 4 },
    });

    await write(`# Architecture\n\nA new intro line.\n\n${section}\n## Storage\nMore files.\n`);
    const after = await fact();
    expect(after?.sha256).toBe(before?.sha256);
    expect(after?.section).toEqual({
      id: 'architecture/policy-resolution',
      startLine: 5,
      endLine: 6,
    });

    expect(
      await fileFact(base, 'architecture.md', { remaining: 10_000 }, 'deployment'),
    ).toMatchObject({
      sectionIssue: {
        reason: 'not-found',
        candidates: ['architecture', 'architecture/policy-resolution', 'architecture/storage'],
      },
    });
  });
});

describe('isEngineStatePath', () => {
  it("leaves SpecFlow's own state out of a folder or glob digest, nothing else", () => {
    const namespaces = ['.nevo'];

    expect(isEngineStatePath('specs/active/demo/.execution/run.json', namespaces)).toBe(true);
    expect(isEngineStatePath('specs/active/demo/.execution/tasks/t.json', namespaces)).toBe(true);
    expect(isEngineStatePath('.nevo/project.yaml', namespaces)).toBe(true);
    expect(isEngineStatePath('specs/active/demo/overview.md', namespaces)).toBe(false);
    expect(isEngineStatePath('specs/active/demo/tasks/t/task.md', namespaces)).toBe(false);
    expect(isEngineStatePath('src/.execution/x.ts', namespaces)).toBe(false);
    expect(isEngineStatePath('.nevo-other/x', namespaces)).toBe(false);
  });
});
