import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';

export const PROJECT_CONFIG_RELATIVE_PATH = '.nevo/config.yaml';
export const LOCAL_CONFIG_RELATIVE_PATH = '.nevo/local/config.yaml';
export const LOCAL_IGNORE_ENTRY = '.nevo/local/';

export interface ProjectLayout {
  readonly root: string;
  readonly projectConfigPath: string;
  readonly localConfigPath: string;
}

export async function resolveProjectLayout(cwd: string): Promise<ProjectLayout> {
  const result = await runGit(cwd, ['rev-parse', '--show-toplevel']);
  if (result.code !== 0) {
    throw new Error(
      `Nevo SpecFlow must be run inside a Git repository: ${result.stderr.trim() || 'git rev-parse failed'}`,
    );
  }

  const root = resolve(result.stdout.trim());

  return {
    root,
    projectConfigPath: join(root, PROJECT_CONFIG_RELATIVE_PATH),
    localConfigPath: join(root, LOCAL_CONFIG_RELATIVE_PATH),
  };
}

export async function isGitIgnored(root: string, relativePath: string): Promise<boolean> {
  const result = await runGit(root, ['check-ignore', '-q', '--', relativePath]);
  if (result.code === 0) {
    return true;
  }

  if (result.code === 1) {
    return false;
  }

  throw new Error(
    `Unable to verify Git ignore rules for ${relativePath}: ${result.stderr.trim() || `git check-ignore exited ${String(result.code)}`}`,
  );
}

export async function isGitTracked(root: string, relativePath: string): Promise<boolean> {
  const result = await runGit(root, ['ls-files', '--error-unmatch', '--', relativePath]);
  if (result.code === 0) {
    return true;
  }

  if (result.code === 1) {
    return false;
  }

  throw new Error(
    `Unable to verify Git tracking state for ${relativePath}: ${result.stderr.trim() || `git ls-files exited ${String(result.code)}`}`,
  );
}

export async function hasUncommittedChanges(root: string, relativePath: string): Promise<boolean> {
  const result = await runGit(root, [
    'status',
    '--porcelain=v1',
    '--untracked-files=all',
    '--',
    relativePath,
  ]);
  if (result.code !== 0) {
    throw new Error(
      `Unable to verify Git status for ${relativePath}: ${result.stderr.trim() || `git status exited ${String(result.code)}`}`,
    );
  }

  return result.stdout.trim().length > 0;
}

interface GitResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

function runGit(cwd: string, args: readonly string[]): Promise<GitResult> {
  return new Promise((resolvePromise, reject) => {
    // No program the repository's configuration names, and no index write that would run a hook.
    const child = spawn('git', ['--no-optional-locks', '-c', 'core.fsmonitor=', ...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('close', (code) => {
      resolvePromise({
        code: code ?? -1,
        stdout,
        stderr,
      });
    });
  });
}
