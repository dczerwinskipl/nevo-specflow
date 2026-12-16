import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { bootstrapProjectHome } from '@nevo/specflow-engine';

import { initializeProject } from '../init/initialize-project';
import { createProgram } from '../program';
import { bootstrapAgents, installPortableSkill, mergeAgentsMd } from './bootstrap';
import { buildAgents, checkAgents, DEFAULT_PROVIDERS } from './generate';
import { renderPortableSkillSource } from './portable-skill';
import { inspectManagedSkillContent } from './render';

const tempDirs: string[] = [];

function makeTempGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'specflow-agents-test-'));
  tempDirs.push(dir);
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], {
    cwd: dir,
    stdio: 'ignore',
  });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
  writeFileSync(join(dir, 'README.md'), '# Repo\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });

  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('mergeAgentsMd', () => {
  it('creates AGENTS.md with nevo markers when absent', () => {
    const result = mergeAgentsMd(undefined);
    expect(result.changed).toBe(true);
    expect(result.content).toContain('<!-- nevo:begin -->');
    expect(result.content).toContain('<!-- nevo:end -->');
  });

  it('preserves user content outside markers and updates only the nevo block', () => {
    const existing = [
      '# Custom Header',
      '',
      'User rule 1.',
      '',
      '<!-- nevo:begin -->',
      'Old block content',
      '<!-- nevo:end -->',
      '',
      'User rule 2.',
      '',
    ].join('\n');

    const result = mergeAgentsMd(existing);
    expect(result.changed).toBe(true);
    expect(result.content).toContain('# Custom Header\n\nUser rule 1.');
    expect(result.content).toContain('User rule 2.');
    expect(result.content).not.toContain('Old block content');
    expect(result.content).toContain('.nevo/agent-instructions.md');
  });

  it('appends the nevo block when AGENTS.md has no markers', () => {
    const existing = '# Team Rules\n\nKeep code clean.\n';
    const result = mergeAgentsMd(existing);
    expect(result.changed).toBe(true);
    expect(result.content.startsWith('# Team Rules\n\nKeep code clean.')).toBe(true);
    expect(result.content).toContain('<!-- nevo:begin -->');
  });
});

describe('agents build, check, and hand-edited file protection', () => {
  it('builds and checks projections without package.json or docs/index.generated.json when knowledge.required is empty', () => {
    const repo = makeTempGitRepo();
    mkdirSync(join(repo, '.nevo', 'agents', 'definitions'), { recursive: true });
    mkdirSync(join(repo, '.nevo', 'agents', 'instructions'), { recursive: true });
    writeFileSync(
      join(repo, '.nevo', 'agents', 'instructions', 'role.md'),
      'Follow repository conventions.\n',
      'utf8',
    );
    writeFileSync(
      join(repo, '.nevo', 'agents', 'definitions', 'worker.yaml'),
      [
        'version: 1',
        'id: nevo-agents:worker',
        'name: Worker',
        'description: Executes tasks.',
        'selection:',
        '  modes: [explicit]',
        'knowledge:',
        '  required: []',
        'instructions:',
        '  - id: role',
        '    title: Role',
        '    source: ../instructions/role.md',
        '    required: true',
        '    applies: always',
        '    delivery: inline',
        '',
      ].join('\n'),
      'utf8',
    );

    const buildResult = buildAgents(repo, DEFAULT_PROVIDERS, 'embed');
    expect(buildResult.written).toEqual([
      '.agents/skills/nevo-agents-worker/SKILL.md',
      '.claude/skills/nevo-agents-worker/SKILL.md',
    ]);
    expect(checkAgents(repo, DEFAULT_PROVIDERS, 'embed')).toEqual([]);

    const skillPath = join(repo, '.agents', 'skills', 'nevo-agents-worker', 'SKILL.md');
    expect(inspectManagedSkillContent(readFileSync(skillPath, 'utf8'))).toBe(
      'unmodified-generated',
    );
  });

  it('protects user-modified SKILL.md and extra user files in skill directories unless --force is passed', () => {
    const repo = makeTempGitRepo();
    mkdirSync(join(repo, '.nevo', 'agents', 'definitions'), { recursive: true });
    mkdirSync(join(repo, '.nevo', 'agents', 'instructions'), { recursive: true });
    writeFileSync(
      join(repo, '.nevo', 'agents', 'instructions', 'role.md'),
      'Original role.\n',
      'utf8',
    );
    writeFileSync(
      join(repo, '.nevo', 'agents', 'definitions', 'worker.yaml'),
      [
        'version: 1',
        'id: nevo-agents:worker',
        'name: Worker',
        'description: Executes tasks.',
        'selection:',
        '  modes: [explicit]',
        'knowledge:',
        '  required: []',
        'instructions:',
        '  - id: role',
        '    title: Role',
        '    source: ../instructions/role.md',
        '    required: true',
        '    applies: always',
        '    delivery: inline',
        '',
      ].join('\n'),
      'utf8',
    );

    buildAgents(repo, DEFAULT_PROVIDERS, 'embed');

    // User edits .claude SKILL.md and adds an extra file in .agents skill dir
    const claudeSkill = join(repo, '.claude', 'skills', 'nevo-agents-worker', 'SKILL.md');
    writeFileSync(claudeSkill, `${readFileSync(claudeSkill, 'utf8')}\nHand-edited note.\n`, 'utf8');
    expect(inspectManagedSkillContent(readFileSync(claudeSkill, 'utf8'))).toBe('user-modified');

    const extraUserFile = join(repo, '.agents', 'skills', 'nevo-agents-worker', 'notes.txt');
    writeFileSync(extraUserFile, 'keep me\n', 'utf8');

    // Update source instruction: build without --force keeps hand-edited claudeSkill
    writeFileSync(
      join(repo, '.nevo', 'agents', 'instructions', 'role.md'),
      'Updated role.\n',
      'utf8',
    );
    const rebuild = buildAgents(repo, DEFAULT_PROVIDERS, 'embed');
    expect(rebuild.skippedEdited).toEqual(['.claude/skills/nevo-agents-worker/SKILL.md']);
    expect(readFileSync(claudeSkill, 'utf8')).toContain('Hand-edited note.');

    const problems = checkAgents(repo, DEFAULT_PROVIDERS, 'embed');
    expect(problems.some((p) => p.includes('modified (user-edited)'))).toBe(true);

    // Remove worker.yaml: pruning removes unmodified .agents/SKILL.md but preserves extraUserFile and dir,
    // and keeps hand-edited .claude/SKILL.md without --force
    rmSync(join(repo, '.nevo', 'agents', 'definitions', 'worker.yaml'));
    writeFileSync(
      join(repo, '.nevo', 'agents', 'definitions', 'other.yaml'),
      [
        'version: 1',
        'id: nevo-agents:other',
        'name: Other',
        'description: Other role.',
        'selection:',
        '  modes: [explicit]',
        'knowledge:',
        '  required: []',
        'instructions:',
        '  - id: role',
        '    title: Role',
        '    source: ../instructions/role.md',
        '    required: true',
        '    applies: always',
        '    delivery: inline',
        '',
      ].join('\n'),
      'utf8',
    );

    const pruneResult = buildAgents(repo, DEFAULT_PROVIDERS, 'embed');
    expect(pruneResult.removed).toContain('.agents/skills/nevo-agents-worker/SKILL.md');
    expect(existsSync(extraUserFile)).toBe(true);
    expect(existsSync(claudeSkill)).toBe(true);

    // With --force, hand-edited stale skill is removed
    const forcedPrune = buildAgents(repo, DEFAULT_PROVIDERS, 'embed', { force: true });
    expect(forcedPrune.removed).toContain('.claude/skills/nevo-agents-worker/SKILL.md');
    expect(existsSync(claudeSkill)).toBe(false);
  });

  it('validates knowledge.required using configured docs.root and renders nevo-specflow docs get', () => {
    const repo = makeTempGitRepo();
    mkdirSync(join(repo, '.nevo', 'agents', 'definitions'), { recursive: true });
    mkdirSync(join(repo, '.nevo', 'agents', 'instructions'), { recursive: true });
    mkdirSync(join(repo, 'documentation'), { recursive: true });
    writeFileSync(join(repo, '.nevo', 'config.yaml'), 'docs:\n  root: documentation\n', 'utf8');
    writeFileSync(
      join(repo, 'documentation', 'index.generated.json'),
      JSON.stringify({ docs: [{ id: 'arch.rules', status: 'current' }] }),
      'utf8',
    );
    writeFileSync(join(repo, '.nevo', 'agents', 'instructions', 'role.md'), 'Role.\n', 'utf8');
    writeFileSync(
      join(repo, '.nevo', 'agents', 'definitions', 'worker.yaml'),
      [
        'version: 1',
        'id: nevo-agents:worker',
        'name: Worker',
        'description: Executes tasks.',
        'selection:',
        '  modes: [explicit]',
        'knowledge:',
        '  required: [arch.rules]',
        'instructions:',
        '  - id: role',
        '    title: Role',
        '    source: ../instructions/role.md',
        '    required: true',
        '    applies: always',
        '    delivery: inline',
        '',
      ].join('\n'),
      'utf8',
    );

    buildAgents(repo, DEFAULT_PROVIDERS, 'embed');
    const rendered = readFileSync(
      join(repo, '.agents', 'skills', 'nevo-agents-worker', 'SKILL.md'),
      'utf8',
    );
    expect(rendered).toContain('nevo-specflow docs get arch.rules');
  });
});

describe('portable skill and bootstrap', () => {
  it('installs portable skill and preserves other user skills', async () => {
    const repo = makeTempGitRepo();
    const otherSkill = join(repo, '.agents', 'skills', 'my-custom-skill', 'SKILL.md');
    mkdirSync(join(repo, '.agents', 'skills', 'my-custom-skill'), { recursive: true });
    writeFileSync(otherSkill, '# Custom\n', 'utf8');

    const result = await installPortableSkill({
      cwd: repo,
      providers: DEFAULT_PROVIDERS,
    });
    expect(result.written).toEqual([
      '.agents/skills/nevo-specflow/SKILL.md',
      '.claude/skills/nevo-specflow/SKILL.md',
    ]);
    expect(readFileSync(otherSkill, 'utf8')).toBe('# Custom\n');
    expect(readFileSync(join(repo, '.agents', 'skills', 'nevo-specflow', 'SKILL.md'), 'utf8')).toBe(
      renderPortableSkillSource(),
    );
  });

  it('bootstraps AGENTS.md, .nevo/agent-instructions.md, starter profiles from shipped archetypes, and skills', async () => {
    const repo = makeTempGitRepo();
    const result = await bootstrapAgents({
      cwd: repo,
      providers: DEFAULT_PROVIDERS,
      content: 'embed',
    });

    expect(existsSync(join(repo, 'AGENTS.md'))).toBe(true);
    expect(existsSync(join(repo, '.nevo', 'agent-instructions.md'))).toBe(true);
    expect(existsSync(join(repo, '.nevo', 'agents', 'definitions', 'implementer.yaml'))).toBe(true);
    expect(existsSync(join(repo, '.nevo', 'agents', 'definitions', 'reviewer.yaml'))).toBe(true);
    expect(existsSync(join(repo, '.agents', 'skills', 'nevo-specflow', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(repo, '.agents', 'skills', 'nevo-agents-implementer', 'SKILL.md'))).toBe(
      true,
    );
    expect(result.written.length).toBeGreaterThan(0);
    expect(checkAgents(repo, DEFAULT_PROVIDERS, 'embed')).toEqual([]);
  });

  it('reports all planned files including nevo-agents-* skills in bootstrap --dry-run without writing', async () => {
    const repo = makeTempGitRepo();
    const dryRun = await bootstrapAgents({
      cwd: repo,
      providers: DEFAULT_PROVIDERS,
      content: 'embed',
      dryRun: true,
    });

    expect(dryRun.written).toContain('AGENTS.md');
    expect(dryRun.written).toContain('.agents/skills/nevo-specflow/SKILL.md');
    expect(dryRun.written).toContain('.agents/skills/nevo-agents-implementer/SKILL.md');
    expect(existsSync(join(repo, 'AGENTS.md'))).toBe(false);
  });

  it('preserves existing .nevo/agents/instructions/<id>.md when definitions folder is absent unless --force is passed', async () => {
    const repo = makeTempGitRepo();
    const customInstructionPath = join(repo, '.nevo', 'agents', 'instructions', 'implementer.md');
    mkdirSync(join(repo, '.nevo', 'agents', 'instructions'), { recursive: true });
    writeFileSync(customInstructionPath, 'My custom implementer rules.\n', 'utf8');

    await bootstrapAgents({
      cwd: repo,
      providers: DEFAULT_PROVIDERS,
      content: 'embed',
    });

    expect(readFileSync(customInstructionPath, 'utf8')).toBe('My custom implementer rules.\n');
    expect(
      readFileSync(join(repo, '.agents', 'skills', 'nevo-agents-implementer', 'SKILL.md'), 'utf8'),
    ).toContain('My custom implementer rules.');
  });

  it('commits bootstrap files, refuses protected branches, retries uncommitted files, and commits removed skills in an initialized project', async () => {
    const repo = makeTempGitRepo();
    execFileSync('git', ['branch', '-M', 'main'], { cwd: repo, stdio: 'ignore' });
    await initializeProject({
      layout: {
        root: repo,
        projectConfigPath: join(repo, '.nevo', 'config.yaml'),
        localConfigPath: join(repo, '.nevo', 'local', 'config.yaml'),
      },
      installDefinitions: false,
      contribution: {
        projectConfig: {
          runtime: { authentication: { mode: 'none' } },
          git: {
            enabled: true,
            integrationTargetBranch: 'main',
            worktrees: { branchPattern: 'feature/{slug}' },
            commits: { protectedBranches: ['main'] },
          },
        },
        localConfig: { runtime: {} },
      },
    });
    await bootstrapProjectHome(repo);
    execFileSync('git', ['add', '.gitignore', '.nevo/config.yaml'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init specflow'], { cwd: repo, stdio: 'ignore' });

    // Protected branch 'main' refuses bootstrap before writing anything
    await expect(
      bootstrapAgents({
        cwd: repo,
        providers: DEFAULT_PROVIDERS,
        content: 'embed',
      }),
    ).rejects.toThrow(/does not commit on this branch/i);
    expect(existsSync(join(repo, 'AGENTS.md'))).toBe(false);

    // Switch to allowed feature branch: uncommitted AGENTS.md must be refused before any write
    execFileSync('git', ['checkout', '-b', 'feature/bootstrap'], { cwd: repo, stdio: 'ignore' });
    const agentsMdPath = join(repo, 'AGENTS.md');
    writeFileSync(agentsMdPath, '# My Uncommitted Rules\n', 'utf8');
    await expect(
      bootstrapAgents({
        cwd: repo,
        providers: DEFAULT_PROVIDERS,
        content: 'embed',
      }),
    ).rejects.toThrow(/uncommitted changes/i);
    expect(readFileSync(agentsMdPath, 'utf8')).toBe('# My Uncommitted Rules\n');
    expect(existsSync(join(repo, '.nevo', 'agent-instructions.md'))).toBe(false);

    // Commit AGENTS.md, then leave user edits in reviewer.md: bootstrap commits only its own files
    execFileSync('git', ['add', 'AGENTS.md'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'commit AGENTS.md'], { cwd: repo, stdio: 'ignore' });
    const userInstructionPath = join(repo, '.nevo', 'agents', 'instructions', 'reviewer.md');
    mkdirSync(join(repo, '.nevo', 'agents', 'instructions'), { recursive: true });
    writeFileSync(userInstructionPath, 'WIP user reviewer rules.\n', 'utf8');

    const bootstrapResult = await bootstrapAgents({
      cwd: repo,
      providers: DEFAULT_PROVIDERS,
      content: 'embed',
    });
    expect(bootstrapResult.commit).toBeDefined();
    expect(readFileSync(userInstructionPath, 'utf8')).toBe('WIP user reviewer rules.\n');
    const statusAfterBootstrap = execFileSync('git', ['status', '--porcelain'], {
      cwd: repo,
      encoding: 'utf8',
    });
    // User's pre-existing uncommitted instruction must stay uncommitted; bootstrap's own files are committed
    expect(statusAfterBootstrap).toContain('.nevo/agents/instructions/reviewer.md');
    expect(statusAfterBootstrap).not.toContain('AGENTS.md');
    expect(statusAfterBootstrap).not.toContain('nevo-specflow/SKILL.md');

    // Commit remaining user file, then remove a definition and re-run bootstrap: stale skill deletion is committed
    execFileSync('git', ['add', '.nevo/agents/instructions/reviewer.md'], {
      cwd: repo,
      stdio: 'ignore',
    });
    execFileSync('git', ['commit', '-m', 'commit user reviewer rules'], {
      cwd: repo,
      stdio: 'ignore',
    });
    rmSync(join(repo, '.nevo', 'agents', 'definitions', 'task-planner.yaml'));
    execFileSync('git', ['add', '.nevo/agents/definitions/task-planner.yaml'], {
      cwd: repo,
      stdio: 'ignore',
    });
    execFileSync('git', ['commit', '-m', 'remove task-planner def'], {
      cwd: repo,
      stdio: 'ignore',
    });

    const pruneBootstrap = await bootstrapAgents({
      cwd: repo,
      providers: DEFAULT_PROVIDERS,
      content: 'embed',
    });
    expect(pruneBootstrap.commit).toBeDefined();
    expect(
      existsSync(join(repo, '.agents', 'skills', 'nevo-agents-task-planner', 'SKILL.md')),
    ).toBe(false);
    const statusAfterPrune = execFileSync('git', ['status', '--porcelain'], {
      cwd: repo,
      encoding: 'utf8',
    });
    expect(statusAfterPrune.trim()).toBe('');
  }, 30_000);

  it('exposes agents skill show through the CLI program', async () => {
    const out: string[] = [];
    const program = createProgram({
      stdout: (line) => out.push(line),
      stderr: () => undefined,
      cwd: '.',
      environment: {},
    });

    await program.parseAsync(['node', 'nevo-specflow', 'agents', 'skill', 'show']);
    expect(out.join('\n')).toContain('name: nevo-specflow');
    expect(out.join('\n')).toContain('local:<os-user>');
  });
});
