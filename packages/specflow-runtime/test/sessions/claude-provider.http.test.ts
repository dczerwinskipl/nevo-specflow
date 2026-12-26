import { mkdtemp, mkdir, writeFile, rm, readdir, realpath, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { bootstrapProjectHome, type SpecFlowEngine } from '@nevo/specflow-engine/testing';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  sessionValidators,
  type SessionSnapshot,
  type ProviderDescriptor,
} from '@nevo/specflow-contracts/sessions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRuntimeApp } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';

const fixture = vi.hoisted(() => ({ entry: '', privateRoot: '', version: '2.1.296', hash: '' }));
// Policy is independently tested with file/registry fixtures. This process integration
// substitutes only installation inspection and the executable entrypoint; the real
// driver, process ownership, registry, coordinator, SQLite Worker and HTTP remain in use.
vi.mock('../../src/features/sessions/providers/claude/installation', () => ({
  inspectClaudeInstallation: () =>
    Promise.resolve({
      executable: process.execPath,
      sha256: fixture.hash,
      fingerprint: fixture.hash + ':' + fixture.version,
      platform: 'win32',
      architecture: 'x64',
      accountScope: 'fixture-account',
      authenticationFingerprint: 'synthetic-login',
      secrets: [],
    }),
}));
// Executable discovery is tested with a fake file system; here the controlled entrypoint is the CLI.
vi.mock('../../src/features/sessions/providers/executable', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../src/features/sessions/providers/executable')>();

  return {
    ...original,
    createExecutableLocator: () => ({
      resolve: () =>
        Promise.resolve({
          path: process.execPath,
          source: 'configured' as const,
          version: '1.0.0',
        }),
    }),
  };
});
vi.mock('../../src/features/sessions/providers/process', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../src/features/sessions/providers/process')>();

  return {
    ...original,
    launchOwnedProcess: (options: Parameters<typeof original.launchOwnedProcess>[0]) =>
      original.launchOwnedProcess({
        ...options,
        args: [fixture.entry, fixture.privateRoot, fixture.version, ...options.args],
      }),
  };
});

const program = `
import { createInterface } from 'node:readline';
import { writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
const version = process.argv[3];
const args = process.argv.slice(4),
  root = process.argv[2];
const at = args.indexOf('--resume'),
  fresh = args.indexOf('--session-id');
const id = at >= 0 ? args[at + 1] : fresh >= 0 ? args[fresh + 1] : undefined;
let count = 0,
  pending = false;
const send = (f) =>
  process.stdout.write(JSON.stringify({ ...f, uuid: randomUUID() }) + '\\n');
const finish = () => {
  if (at >= 0) send({
    type: 'system', subtype: 'thinking_tokens', session_id: id,
    estimated_tokens: 3, estimated_tokens_delta: 1,
  });
  send({
    type: 'assistant',
    session_id: id,
    message: {
      id: 'message_' + count,
      content: [{ type: 'text', text: 'Native turn ' + count }],
    },
  });
  send({
    type: 'result',
    session_id: id,
    subtype: 'success',
    is_error: false,
    result: 'Native turn ' + count,
    usage: { input_tokens: 2, output_tokens: 3 },
  });
};
createInterface({ input: process.stdin }).on('line', async (line) => {
  try {
    const f = JSON.parse(line);
    if (f.type === 'control_request') {
      send({
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: f.request_id,
          response: {
            claude_code_version: version,
            models: [{ value: 'default', displayName: 'Fixture model' }],
          },
        },
      });
      return;
    }
    if (f.type === 'user') {
      if (f.client_composed !== true) throw Error('literal input missing');
      if (at >= 0)
        count = Number(await readFile(join(root, id + '.txt'), 'utf8'));
      else count = 0;
      count++;
      await writeFile(join(root, id + '.txt'), String(count));
      send({
        type: 'system',
        subtype: 'init',
        session_id: id,
        cwd: process.cwd(),
        permissionMode: args[args.indexOf('--permission-mode')+1],
        claude_code_version: version,
        // As the real CLI: the servers and the allowed tools of the launch arguments.
        tools: [
          ...args[args.indexOf('--tools')+1].split(','),
          ...args[args.indexOf('--allowedTools')+1].split(','),
        ],
        mcp_servers: Object.keys(
          JSON.parse(args[args.indexOf('--mcp-config')+1]).mcpServers,
        ).map((name) => ({ name, status: 'connected', source: 'sdk' })),
        plugins: [],
      });
      if (f.message.content === 'write') {
        if(args[args.indexOf('--permission-mode')+1]!=='acceptEdits')throw Error('wrong native mode');
        await writeFile(join(process.cwd(),'agent-output.txt'), 'controlled write '+count);
      }
      if (f.message.content === 'quota') {
        send({
          type: 'assistant',
          session_id: id,
          error: 'rate_limit',
          message: {
            id: 'error_message',
            content: [{ type: 'text', text: 'private native diagnostic' }],
          },
        });
        send({
          type: 'result',
          session_id: id,
          subtype: 'success',
          is_error: true,
          terminal_reason: 'api_error',
          stop_reason: 'stop_sequence',
          api_error_status: 429,
          result: 'private native diagnostic',
        });
        return;
      }
      if (f.message.content === 'picture') {
        // The order of fields and the two copies of the picture are those of the real CLI.
        const data = 'iVBORw0KGgo' + 'PiCtUrE+'.repeat(640 * 1024);
        send({
          type: 'assistant',
          session_id: id,
          message: {
            id: 'read_message',
            content: [
              { type: 'tool_use', id: 'read_1', name: 'Read', input: { file_path: 'sheet.png' } },
            ],
          },
        });
        process.stdout.write(
          JSON.stringify({
            type: 'user',
            message: {
              role: 'user',
              content: [
                {
                  tool_use_id: 'read_1',
                  type: 'tool_result',
                  content: [
                    { type: 'image', source: { type: 'base64', data, media_type: 'image/png' } },
                  ],
                },
              ],
            },
            parent_tool_use_id: null,
            session_id: id,
            uuid: randomUUID(),
            tool_use_result: { type: 'image', file: { base64: data, type: 'image/png' } },
          }) + '\\n',
        );
      }
      if (f.message.content === 'question') {
        const questions = [
          {
            question: 'Choose database',
            options: [{ label: 'SQLite' }, { label: 'Postgres' }],
            multiSelect: false,
          },
        ];
        send({
          type: 'assistant',
          session_id: id,
          message: {
            id: 'ask_message',
            content: [
              {
                type: 'tool_use',
                id: 'tool_1',
                name: 'AskUserQuestion',
                input: { questions },
              },
            ],
          },
        });
        send({
          type: 'control_request',
          request_id: 'question_1',
          request: {
            subtype: 'can_use_tool',
            tool_name: 'AskUserQuestion',
            tool_use_id: 'tool_1',
            input: { questions },
          },
        });
        pending = true;
        return;
      }
      finish();
      return;
    }
    if (f.type === 'control_response' && pending) {
      if (
        f.response.response.updatedInput.answers['Choose database'] !== 'SQLite'
      )
        throw Error('wrong answer');
      pending = false;
      send({
        type: 'user',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'tool_1', content: 'SQLite' },
          ],
        },
      });
      finish();
    }
  } catch {
    process.exitCode = 1;
    process.stdin.destroy();
  }
});
`;
let app: FastifyInstance | undefined;
let root = '';
let engine: SpecFlowEngine | undefined;
async function open() {
  const config = passwordConfig();
  app = await createRuntimeApp(
    {
      ...config,
      authentication: { ...config.authentication, mode: 'none' },
      sessions: {
        enabled: true,
        providers: { mock: { enabled: true }, claude: { enabled: true } },
      },
    },
    {
      ...(engine ? { specs: { engine } } : {}),
      sessions: {
        storage: {
          directory: join(root, 'store'),
          projectId: engine?.context.project.projectId ?? 'project',
          workspace: join(root, 'workspace'),
        },
      },
    },
  );
}

async function setup(writable = false) {
  fixture.version = '2.1.296';
  fixture.hash = '76de74f7694a5bdc03378a5f837c9e132827bf004c98c276bc4e9094ff06769a';
  // Match the verified Engine workspace contract. POSIX cwd resolves aliases such as
  // macOS /var -> /private/var before the provider emits its initialization frame.
  root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-claude-http-')));
  await mkdir(join(root, 'workspace'));
  if (writable) {
    const workspace = join(root, 'workspace');
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: workspace, windowsHide: true, stdio: 'pipe' });
    git('init', '-q');
    await mkdir(join(workspace, '.nevo'));
    await writeFile(join(workspace, '.gitignore'), '.nevo/local/\n');
    await writeFile(join(workspace, '.nevo/config.yaml'), 'runtime: {}\ngit:\n  enabled: false\n');
    git('add', '.gitignore', '.nevo/config.yaml');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-qm',
      'initial',
    );
    engine = await bootstrapProjectHome(workspace);
  }

  fixture.privateRoot = join(root, 'native');
  await mkdir(fixture.privateRoot);
  fixture.entry = join(root, 'native-provider.mjs');
  await writeFile(fixture.entry, program);
  await open();
  const created = await app!.inject({
    method: 'POST',
    url: '/api/sessions',
    payload: {
      requestId: randomUUID(),
      providerId: 'claude',
      mode: writable ? 'workspace-write' : 'read-only',
      ...(writable ? { providerModeId: 'acceptEdits' } : {}),
    },
  });
  expect(created.statusCode).toBe(201);

  return created.json<{ sessionId: string }>().sessionId;
}

const snapshot = async (sessionId: string) =>
  (await app!.inject('/api/sessions/' + sessionId)).json<SessionSnapshot>();
async function start(sessionId: string, message: string) {
  const response = await app!.inject({
    method: 'POST',
    url: '/api/sessions/' + sessionId + '/turns',
    payload: { requestId: randomUUID(), message },
  });
  expect(response.statusCode).toBe(202);

  return response.json<{ turnId: string }>().turnId;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
  engine = undefined;
  if (root) {
    await rm(root, { recursive: true, force: true });
  }
});
describe('Claude driver through the real process/store/HTTP boundary', () => {
  it(
    'executes two writable turns through Engine admission and resumes the same native context',
    async () => {
      const sessionId = await setup(true);
      for (let turn = 1; turn <= 2; turn++) {
        await start(sessionId, 'write');
        await vi.waitFor(
          async () => expect((await snapshot(sessionId)).activeTurn).toBeUndefined(),
          { timeout: 10000 },
        );
        expect((await snapshot(sessionId)).entries.at(-1)?.text.text).toBe('completed');
        expect(await readFile(join(root, 'workspace', 'agent-output.txt'), 'utf8')).toBe(
          'controlled write ' + turn,
        );
      }

      expect(
        (await readdir(fixture.privateRoot)).filter((name) => name.endsWith('.txt')),
      ).toHaveLength(1);
      const providers = (await app!.inject('/api/session-providers')).json<{
        items: ProviderDescriptor[];
      }>();
      expect(
        providers.items.find((provider) => provider.providerId === 'claude')?.providerModes,
      ).toContainEqual(
        expect.objectContaining({
          modeId: 'acceptEdits',
          readiness: 'ready',
          authorized: true,
          compatibility: 'provisional',
        }),
      );
    },
    process.platform === 'win32' ? 120000 : 30000,
  );
  it.each(['2.1.296', '2.1.297', '9.0.0'])(
    'runs updated compatible %s as provisional after discovery-to-start replacement',
    async (version) => {
      const sessionId = await setup();
      fixture.hash = 'a'.repeat(64);
      fixture.version = version;
      await start(sessionId, 'Updated provider');
      await vi.waitFor(
        async () => expect((await snapshot(sessionId)).entries.at(-1)?.text.text).toBe('completed'),
        { timeout: 5000 },
      );
      const providers = (await app!.inject('/api/session-providers')).json<{
        items: ProviderDescriptor[];
      }>();
      expect(providers.items.find((provider) => provider.providerId === 'claude')).toMatchObject({
        readiness: 'ready',
        compatibility: { classification: 'provisional', version },
      });
      expect(
        (await snapshot(sessionId)).entries.some((entry) => entry.text.text === 'Native turn 1'),
      ).toBe(true);
    },
    20000,
  );
  it('completes a Turn whose agent opened a picture of several megabytes, and keeps none of it', async () => {
    const sessionId = await setup();
    await start(sessionId, 'picture');
    await vi.waitFor(
      async () => expect((await snapshot(sessionId)).entries.at(-1)?.text.text).toBe('completed'),
      { timeout: 10000 },
    );
    await app!.close();
    app = undefined;
    const files = await readdir(join(root, 'store'), { recursive: true, withFileTypes: true });
    const stored = Buffer.concat(
      await Promise.all(
        files
          .filter((file) => file.isFile())
          .map((file) => readFile(join(file.parentPath, file.name))),
      ),
    );
    // The store is not empty: it has the call and names the picture it returned.
    expect(stored.includes('sheet.png')).toBe(true);
    expect(stored.includes('[not kept]')).toBe(true);
    expect(stored.includes('PiCtUrE+')).toBe(false);
  }, 20000);
  it('keeps a safe quota explanation readable after Runtime restart without exposing native error prose', async () => {
    const sessionId = await setup();
    await start(sessionId, 'quota');
    await vi.waitFor(
      async () => expect((await snapshot(sessionId)).entries.at(-1)?.text.text).toBe('failed'),
      { timeout: 5000 },
    );
    await app!.close();
    app = undefined;
    await open();
    const state = await snapshot(sessionId);
    expect(
      state.entries.some(
        (entry) =>
          entry.kind === 'commentary' &&
          entry.text.text === 'Claude quota or rate limit prevented the operation.',
      ),
    ).toBe(true);
    expect(JSON.stringify(state)).not.toContain('private native diagnostic');
  }, 20000);
  it('answers one live question, rejects over-selection before admission, reloads and resumes the exact native conversation', async () => {
    const sessionId = await setup();
    const providers = (await app!.inject('/api/session-providers')).json<{
      items: { providerId: string }[];
    }>();
    expect(providers.items.map((provider) => provider.providerId)).toEqual(['mock', 'claude']);
    await start(sessionId, 'question');
    await vi.waitFor(async () => expect((await snapshot(sessionId)).interaction).toBeDefined(), {
      timeout: 5000,
    });
    const interaction = (await snapshot(sessionId)).interaction!;
    const url =
      '/api/sessions/' + sessionId + '/interactions/' + interaction.interactionId + '/respond';
    const invalid = await app!.inject({
      method: 'POST',
      url,
      payload: { requestId: randomUUID(), kind: 'question', answer: { optionIds: ['0', '1'] } },
    });
    expect(invalid.statusCode).toBe(400);
    expect((await snapshot(sessionId)).interaction?.interactionId).toBe(interaction.interactionId);
    const response = await app!.inject({
      method: 'POST',
      url,
      payload: { requestId: randomUUID(), kind: 'question', answer: { optionIds: ['0'] } },
    });
    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({
      turnId: interaction.turnId,
      interactionId: interaction.interactionId,
    });
    expect(sessionValidators.respondResult(response.json())).toBe(true);
    await vi.waitFor(
      async () => {
        const state = await snapshot(sessionId);
        expect({ active: state.activeTurn, last: state.entries.at(-1)?.text.text }).toEqual({
          active: undefined,
          last: 'completed',
        });
      },
      { timeout: 5000 },
    );
    const before = await snapshot(sessionId);
    expect(
      before.entries.some(
        (entry) => entry.kind === 'answer' && entry.text.text === 'Native turn 1',
      ),
    ).toBe(true);
    expect(before.session.capabilities.permissions).toBe(false);
    await app!.close();
    app = undefined;
    await open();
    await start(sessionId, 'continue');
    await vi.waitFor(
      async () =>
        expect(
          (await snapshot(sessionId)).entries.some(
            (entry) => entry.kind === 'answer' && entry.text.text === 'Native turn 2',
          ),
        ).toBe(true),
      { timeout: 5000 },
    );
    await vi.waitFor(async () => expect((await snapshot(sessionId)).activeTurn).toBeUndefined(), {
      timeout: 5000,
    });
    expect(await readdir(fixture.privateRoot)).toHaveLength(1);
    expect(await readdir(join(root, 'workspace'))).toEqual([]);
  }, 20000);
  it('cancels a live question and then allows a new Turn in the same native context', async () => {
    const sessionId = await setup();
    const turnId = await start(sessionId, 'question');
    await vi.waitFor(async () => expect((await snapshot(sessionId)).interaction).toBeDefined(), {
      timeout: 5000,
    });
    const response = await app!.inject({
      method: 'POST',
      url: '/api/sessions/' + sessionId + '/turns/' + turnId + '/cancel',
      payload: { requestId: randomUUID() },
    });
    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ turnId });
    expect(sessionValidators.cancelResult(response.json())).toBe(true);
    await vi.waitFor(
      async () => expect((await snapshot(sessionId)).entries.at(-1)?.text.text).toBe('cancelled'),
      { timeout: 5000 },
    );
    expect((await snapshot(sessionId)).interaction).toBeUndefined();
    await start(sessionId, 'continue');
    await vi.waitFor(
      async () =>
        expect(
          (await snapshot(sessionId)).entries.some(
            (entry) => entry.kind === 'answer' && entry.text.text === 'Native turn 2',
          ),
        ).toBe(true),
      { timeout: 5000 },
    );
    await vi.waitFor(async () => expect((await snapshot(sessionId)).activeTurn).toBeUndefined(), {
      timeout: 5000,
    });
  }, 20000);
});
