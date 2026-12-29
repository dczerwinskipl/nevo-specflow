import { mkdtemp, mkdir, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { launchOwnedProcess } from '../process';
import { disabledCodexFeatures } from './installation';
import { probeCodex } from './probe';
import { projectFolder } from './project-folder.fixture';

let root = '';
afterEach(async () => {
  if (root) {
    await rm(root, { recursive: true, force: true });
    root = '';
  }
});

/** Runs the probe against a Codex process that answers each request; no real process starts. */
async function probeSynthetic(homeName = 'home') {
  root = await mkdtemp(join(tmpdir(), 'codex-probe-'));
  const workspace = join(root, 'workspace');
  const home = join(root, homeName);
  const temporaryRoot = join(root, 'tmp');
  await Promise.all([mkdir(workspace), mkdir(home), mkdir(temporaryRoot)]);
  const requests = { rateLimits: false };
  const folders: string[] = [];
  const dispose = vi.fn(() =>
    Promise.resolve({
      process: { state: 'stopped' as const, reason: 'group-exited' as const },
      cleanup: [],
    }),
  );

  const launch: typeof launchOwnedProcess = (options) => {
    folders.push(options.cwd);
    const queue: string[] = [];
    let notify: (() => void) | undefined;
    let closed = false;
    const push = (payload: Record<string, unknown>) => {
      queue.push(JSON.stringify(payload));
      notify?.();
      notify = undefined;
    };

    return Promise.resolve({
      done: Promise.resolve({ code: 0, signal: null }),
      endInput: () => {
        closed = true;
        notify?.();

        return Promise.resolve();
      },
      dispose: () => {
        closed = true;
        notify?.();

        return dispose();
      },
      write(line) {
        const message = JSON.parse(line) as {
          id?: number;
          method?: string;
          params?: Record<string, unknown>;
        };
        if (message.id === undefined) {
          return Promise.resolve();
        }

        switch (message.method) {
          case 'initialize':
            push({ id: message.id, result: { userAgent: 'codex-test/1.0', codexHome: home } });
            push(projectFolder.notice);
            break;
          case 'configRequirements/read':
            push({ id: message.id, result: { requirements: null } });
            break;
          case 'experimentalFeature/list':
            push({
              id: message.id,
              result: {
                data: [
                  { name: 'code_mode_host', enabled: true },
                  ...disabledCodexFeatures.map((name) => ({ name, enabled: false })),
                ],
                nextCursor: null,
              },
            });
            break;
          case 'config/read':
            push({ id: message.id, result: { layers: projectFolder.layers } });
            break;
          case 'mcpServerStatus/list':
            push({ id: message.id, result: { data: [], nextCursor: null } });
            break;
          case 'account/read':
            push({ id: message.id, result: { account: { type: 'chatgpt' } } });
            break;
          case 'model/list':
            push({
              id: message.id,
              result: {
                data: [
                  {
                    model: 'gpt-5-codex',
                    displayName: 'GPT-5 Codex',
                    supportedReasoningEfforts: [{ reasoningEffort: 'medium' }],
                  },
                ],
                nextCursor: null,
              },
            });
            break;
          case 'collaborationMode/list':
            push({ id: message.id, result: { data: [{ mode: 'default' }] } });
            break;
          case 'thread/start':
            push({
              id: message.id,
              result: {
                thread: { id: 'thr-1', cwd: workspace, ephemeral: true },
                cwd: workspace,
                approvalPolicy: 'on-request',
                approvalsReviewer: 'user',
                sandbox: {
                  type: 'workspaceWrite',
                  writableRoots: [workspace],
                  networkAccess: false,
                  excludeTmpdirEnvVar: true,
                  excludeSlashTmp: true,
                },
              },
            });
            break;
          case 'account/rateLimits/read':
            requests.rateLimits = true;
            push({
              id: message.id,
              result: {
                ordinaryUsageAllowed: false,
                rateLimits: { primary: { usedPercent: 100 } },
              },
            });
            break;
          case 'command/exec':
            push({
              id: message.id,
              result: { exitCode: 23, stdout: 'specflow-probe-start\ndenied' },
            });
            break;
          default:
            push({ id: message.id, error: { code: -32601, message: 'unknown method' } });
        }

        return Promise.resolve();
      },
      endedMidLine: () => false,
      async *lines() {
        while (!closed || queue.length > 0) {
          if (queue.length > 0) {
            yield queue.shift()!;
            continue;
          }

          await new Promise<void>((resolve) => {
            notify = resolve;
          });
        }
      },
    });
  };

  const result = await probeCodex(
    {
      platform: 'win32',
      architecture: 'x64',
      fingerprint: 'c'.repeat(64),
      version: '0.167.0',
      executable: 'C:\\synthetic\\codex.exe',
      sha256: '0'.repeat(64),
      home,
      accountScope: 'a'.repeat(64),
      authenticationFingerprint: 'b'.repeat(64),
      environment: { values: {}, sources: {} },
      secrets: [],
      workspace,
      temporaryRoot,
      signal: new AbortController().signal,
    },
    launch,
  );

  return { result, dispose, requests, folders, workspace, home, temporaryRoot };
}

describe('probeCodex', () => {
  it('succeeds when account/rateLimits/read reports ordinaryUsageAllowed: false', async () => {
    const { result, dispose, requests } = await probeSynthetic();

    expect(requests.rateLimits).toBe(true);
    expect(result.models.map((model) => model.modelId)).toEqual(['gpt-5-codex']);
    expect(result.modes).toEqual(['default']);
    expect(dispose).toHaveBeenCalledTimes(2);
  });

  // Windows cannot create a temporary folder below a path of about 200 characters, and the private
  // home of a user with a longer name is that long.
  it('checks the sandbox in the temporary root, whatever the length of the private home', async () => {
    const { result, folders, workspace, home, temporaryRoot } = await probeSynthetic(
      'h'.repeat(200),
    );

    expect(folders).toHaveLength(2);
    expect(folders[0]).toBe(workspace);
    expect(dirname(dirname(folders[1]!))).toBe(temporaryRoot);
    expect(result.boundary).toBeDefined();
    expect(await readdir(home)).toEqual([]);
  });
});
