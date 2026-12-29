import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { codexMetadata, initializeCodex, type CodexPeer } from './connection';
import { disabledCodexFeatures } from './installation';
import { projectFolder } from './project-folder.fixture';

const { notice, layers } = projectFolder;

describe('the notice about the .codex folder of a project', () => {
  it('is accepted as Codex sends it', () => {
    expect(codexMetadata(notice)).toBe(true);
  });

  it.each([
    ['a request', { ...notice, id: 1 }],
    ['one with details', { ...notice, params: { ...notice.params, details: 'invalid value' } }],
    ['one about a file', { ...notice, params: { ...notice.params, path: 'C:\\config.toml' } }],
    [
      'one with a place in a file',
      {
        ...notice,
        params: {
          ...notice.params,
          range: { start: { line: 1, column: 1 }, end: { line: 1, column: 2 } },
        },
      },
    ],
    ['one without text', { ...notice, params: { details: null } }],
    ['one that is too long', { ...notice, params: { summary: 'x'.repeat(8193), details: null } }],
    ['another warning', { ...notice, method: 'windows/worldWritableWarning' }],
  ])('is refused as %s', (_name, message) => {
    expect(codexMetadata(message)).toBe(false);
  });
});

describe('initializeCodex', () => {
  const home = resolve('private-home');
  const workspace = resolve('project');

  function initialize(config: unknown) {
    const requests: { method: string; params: Record<string, unknown> }[] = [];
    const answers: Record<string, unknown> = {
      initialize: { userAgent: 'controlled', codexHome: home },
      'configRequirements/read': { requirements: null },
      'config/read': config,
      'experimentalFeature/list': {
        data: [
          { name: 'code_mode_host', enabled: true },
          ...disabledCodexFeatures.map((name) => ({ name, enabled: false })),
        ],
      },
      'mcpServerStatus/list': { data: [] },
    };
    const peer = {
      request(method: string, params: Record<string, unknown>) {
        requests.push({ method, params });

        return Promise.resolve(answers[method]);
      },
      notify: () => Promise.resolve(),
    } as unknown as CodexPeer;

    return {
      requests,
      done: initializeCodex(peer, new AbortController().signal, home, workspace),
    };
  }

  it('starts in a project whose settings Codex reports as disabled', async () => {
    const { done, requests } = initialize({ layers });
    await expect(done).resolves.toBeUndefined();
    expect(requests).toContainEqual({
      method: 'config/read',
      params: { includeLayers: true, cwd: workspace },
    });
  });

  it.each([
    ['no reason', null],
    ['an empty reason', ''],
  ])('refuses settings of the project with %s for being disabled', async (_name, reason) => {
    const { done } = initialize({
      layers: layers.map((layer) => ({ ...layer, disabledReason: reason })),
    });
    await expect(done).rejects.toMatchObject({ kind: 'protocol' });
  });

  it('refuses an answer that does not tell the layers', async () => {
    await expect(initialize({ layers: null }).done).rejects.toMatchObject({ kind: 'protocol' });
  });
});
