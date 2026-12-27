import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { GitCheckoutLayout } from '@nevo/specflow-engine/testing';
import { afterEach, describe, expect, it } from 'vitest';

import {
  assertProjectCanInitialize,
  type ConfigWriteOptions,
  initializeProject,
} from '../src/init/initialize-project';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function repository(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'specflow-init-'));
  dirs.push(root);
  await mkdir(join(root, '.git'));
  await mkdir(join(root, '.nevo', 'agents', 'definitions'), { recursive: true });

  return root;
}

function layout(root: string): GitCheckoutLayout {
  return {
    root,
    projectConfigPath: join(root, '.nevo', 'config.yaml'),
    localConfigPath: join(root, '.nevo', 'local', 'config.yaml'),
  };
}

const contribution = {
  projectConfig: { runtime: { marker: 'runtime-project' } },
  localConfig: { runtime: { marker: 'runtime-local' } },
};

describe('project initialization', () => {
  it('writes already-collected product contributions', async () => {
    const root = await repository();

    const result = await initializeProject({
      layout: layout(root),
      contribution,
      isIgnored: () => Promise.resolve(true),
    });

    expect(result.projectConfigPath).toBe(join(root, '.nevo', 'config.yaml'));
    expect(result.localConfigPath).toBe(join(root, '.nevo', 'local', 'config.yaml'));

    const project = await readFile(result.projectConfigPath, 'utf8');
    const local = await readFile(result.localConfigPath, 'utf8');
    const gitignore = await readFile(join(root, '.gitignore'), 'utf8');

    expect(project).toContain('runtime:');
    expect(project).toContain('marker: runtime-project');
    expect(local).toContain('runtime:');
    expect(local).toContain('marker: runtime-local');
    expect(gitignore).toContain('.nevo/local/');
  });

  it('does not leave staging files after successful initialization', async () => {
    const root = await repository();

    await initializeProject({
      layout: layout(root),
      contribution,
      isIgnored: () => Promise.resolve(true),
    });

    const nevoFiles = await readdir(join(root, '.nevo'), { recursive: true });
    expect(nevoFiles.some((path) => path.includes('.init.') && path.endsWith('.tmp'))).toBe(false);
  });

  it('rechecks admission at persistence time after an earlier wizard admission check', async () => {
    const root = await repository();
    const projectConfigPath = join(root, '.nevo', 'config.yaml');

    await assertProjectCanInitialize(layout(root));
    await writeFile(projectConfigPath, 'runtime: { concurrent: project }\n', 'utf8');

    await expect(
      initializeProject({
        layout: layout(root),
        contribution,
        isIgnored: () => Promise.resolve(true),
      }),
    ).rejects.toThrowError(/already initialized/);

    await expect(readFile(projectConfigPath, 'utf8')).resolves.toBe(
      'runtime: { concurrent: project }\n',
    );
    await expect(
      readFile(join(root, '.nevo', 'local', 'config.yaml'), 'utf8'),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('completes a configuration without runtime, keeping its sections and comments', async () => {
    const root = await repository();
    const projectConfigPath = join(root, '.nevo', 'config.yaml');
    const localConfigPath = join(root, '.nevo', 'local', 'config.yaml');
    await mkdir(join(root, '.nevo', 'local'), { recursive: true });
    await writeFile(projectConfigPath, '# Documentation only.\ndocs:\n  root: handbook\n', 'utf8');
    await writeFile(localConfigPath, 'ai:\n  embeddings: { baseUrl: x, model: m }\n', 'utf8');

    await initializeProject({
      layout: layout(root),
      contribution,
      isIgnored: () => Promise.resolve(true),
    });

    await expect(readFile(projectConfigPath, 'utf8')).resolves.toBe(
      '# Documentation only.\ndocs:\n  root: handbook\nruntime:\n  marker: runtime-project\n',
    );
    await expect(readFile(localConfigPath, 'utf8')).resolves.toContain(
      'ai:\n  embeddings: { baseUrl: x, model: m }\nruntime:\n',
    );
    await expect(assertProjectCanInitialize(layout(root))).rejects.toThrowError(
      `Nevo SpecFlow is already initialized: ${projectConfigPath}`,
    );
  });

  it('refuses a section init writes before anything is asked', async () => {
    const root = await repository();
    const projectConfigPath = join(root, '.nevo', 'config.yaml');
    await writeFile(projectConfigPath, 'docs: {}\ngit:\n  enabled: true\n', 'utf8');

    await expect(assertProjectCanInitialize(layout(root))).rejects.toThrowError(
      `Refusing to overwrite the existing 'git' section of ${projectConfigPath}; remove it and run init again.`,
    );
  });

  it('does not treat existing committed .nevo definitions as an initialized config', async () => {
    const root = await repository();

    await expect(
      initializeProject({
        layout: layout(root),
        contribution,
        isIgnored: () => Promise.resolve(true),
      }),
    ).resolves.toMatchObject({
      projectConfigPath: join(root, '.nevo', 'config.yaml'),
    });
  });

  it('refuses to write local secrets when Git ignore cannot be proven effective', async () => {
    const root = await repository();
    await writeFile(join(root, '.gitignore'), '.nevo/local/\n!.nevo/local/config.yaml\n', 'utf8');

    await expect(
      initializeProject({
        layout: layout(root),
        contribution,
        isIgnored: () => Promise.resolve(false),
      }),
    ).rejects.toThrowError(/Git does not ignore \.nevo\/local\/config\.yaml/);

    await expect(readFile(join(root, '.nevo', 'config.yaml'), 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(await readFile(join(root, '.gitignore'), 'utf8')).toBe(
      '.nevo/local/\n!.nevo/local/config.yaml\n',
    );
  });

  it('appends a final canonical ignore rule when an existing rule is negated later', async () => {
    const root = await repository();
    await writeFile(join(root, '.gitignore'), '.nevo/local/\n!.nevo/local/config.yaml\n', 'utf8');
    const checks = [false, true];

    await initializeProject({
      layout: layout(root),
      contribution,
      isIgnored: () => Promise.resolve(checks.shift() ?? true),
    });

    expect((await readFile(join(root, '.gitignore'), 'utf8')).trimEnd()).toMatch(
      /\.nevo\/local\/$/u,
    );
  });

  it('rolls back local config and gitignore when the final project write fails', async () => {
    const root = await repository();
    await writeFile(join(root, '.gitignore'), 'node_modules/\n', 'utf8');

    const writeConfigFile = async (
      path: string,
      content: string,
      options: ConfigWriteOptions,
    ): Promise<void> => {
      if (!options.local) {
        throw new Error('simulated project write failure');
      }

      await writeFile(path, content, 'utf8');
    };

    await expect(
      initializeProject({
        layout: layout(root),
        contribution,
        isIgnored: () => Promise.resolve(true),
        writeConfigFile,
      }),
    ).rejects.toThrowError(/simulated project write failure/);

    await expect(
      readFile(join(root, '.nevo', 'local', 'config.yaml'), 'utf8'),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(join(root, '.nevo', 'config.yaml'), 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(await readFile(join(root, '.gitignore'), 'utf8')).toBe('node_modules/\n');
  });

  it('puts back a completed local config byte for byte when the project write fails', async () => {
    const root = await repository();
    const projectConfigPath = join(root, '.nevo', 'config.yaml');
    const localConfigPath = join(root, '.nevo', 'local', 'config.yaml');
    const local = '# mine\r\nai:\r\n  embeddings: { baseUrl: x, model: m }\r\n';
    await mkdir(join(root, '.nevo', 'local'), { recursive: true });
    await writeFile(projectConfigPath, 'docs: {}\n', 'utf8');
    await writeFile(localConfigPath, local, 'utf8');

    await expect(
      initializeProject({
        layout: layout(root),
        contribution,
        isIgnored: () => Promise.resolve(true),
        writeConfigFile: async (path, content, options) => {
          if (!options.local) {
            throw new Error('simulated project write failure');
          }

          await writeFile(path, content, 'utf8');
        },
      }),
    ).rejects.toThrowError(/simulated project write failure/);

    expect(await readFile(localConfigPath, 'utf8')).toBe(local);
    expect(await readFile(projectConfigPath, 'utf8')).toBe('docs: {}\n');
  });

  describe('default definitions', () => {
    it('writes the shipped definitions before the configuration marker and reports their paths', async () => {
      const root = await repository();
      const result = await initializeProject({
        layout: layout(root),
        contribution,
        isIgnored: () => Promise.resolve(true),
      });
      const paths = [...(result.definitions?.keys() ?? [])];
      expect(paths).toHaveLength(31);
      expect(paths.every((path) => path.startsWith('.nevo/definitions/'))).toBe(true);
      await expect(
        readFile(join(root, '.nevo', 'definitions', 'document-type', 'overview.yaml'), 'utf8'),
      ).resolves.toContain('overview');
    });

    it('writes none with installDefinitions false', async () => {
      const root = await repository();
      const result = await initializeProject({
        layout: layout(root),
        contribution,
        installDefinitions: false,
        isIgnored: () => Promise.resolve(true),
      });
      expect(result.definitions).toBeUndefined();
      await expect(readdir(join(root, '.nevo', 'definitions'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
    });

    it('removes the definitions it wrote when the configuration write fails', async () => {
      const root = await repository();
      const writeConfigFile = async (
        path: string,
        content: string,
        options: ConfigWriteOptions,
      ): Promise<void> => {
        if (!options.local) {
          throw new Error('simulated project write failure');
        }

        await writeFile(path, content, 'utf8');
      };

      await expect(
        initializeProject({
          layout: layout(root),
          contribution,
          isIgnored: () => Promise.resolve(true),
          writeConfigFile,
        }),
      ).rejects.toThrowError(/simulated project write failure/);
      await expect(readdir(join(root, '.nevo', 'definitions'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
    });

    it('leaves definitions the owner already has untouched and reports none written', async () => {
      const root = await repository();
      const mine = join(root, '.nevo', 'definitions', 'document-type');
      await mkdir(mine, { recursive: true });
      await writeFile(join(mine, 'mine.yaml'), 'owner file');
      const result = await initializeProject({
        layout: layout(root),
        contribution,
        isIgnored: () => Promise.resolve(true),
      });
      expect(result.definitions).toBeUndefined();
      expect(await readdir(mine)).toEqual(['mine.yaml']);
      // A failure afterwards must not remove the owner's folder.
    });
  });
});
