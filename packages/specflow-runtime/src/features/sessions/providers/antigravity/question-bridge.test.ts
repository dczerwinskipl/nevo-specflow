import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { ArtifactVersion } from '@nevo/specflow-contracts/sessions';
import { expect, it, vi } from 'vitest';
import type { TurnArtifacts } from '../../turn-artifacts/port';
import { createAntigravityQuestionBridge } from './question-bridge';

it('registers only the shared question tool in private native MCP configuration', async () => {
  const bridge = await createAntigravityQuestionBridge({
    invocation: { sessionId: randomUUID(), turnId: randomUUID(), invocationId: randomUUID() },
    emit: () => Promise.resolve(),
    signal: new AbortController().signal,
  });
  try {
    const servers = bridge.configuration.mcpServers;
    expect(Object.keys(servers)).toEqual(['specflow-interactions']);
    expect(servers['specflow-interactions']).toEqual({
      serverUrl: bridge.nativeHookClientConfiguration.baseUrl + '/mcp',
      headers: { Authorization: bridge.nativeHookClientConfiguration.token },
      enabledTools: ['ask_user'],
      timeoutSeconds: -1,
    });
    expect(bridge.permissionRule).toBe('mcp(specflow-interactions/ask_user)');
  } finally {
    await bridge.close();
  }
});

it('carries the artifact tools with a whole diagram, once the Turn was admitted', async () => {
  const artifact: ArtifactVersion = {
    artifactId: randomUUID(),
    type: 'mermaid',
    title: 'Flow',
    version: 1,
    mediaType: 'text/vnd.mermaid',
    bytes: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  const artifacts = {
    publish: vi.fn<TurnArtifacts['publish']>(() => Promise.resolve(artifact)),
    list: vi.fn<TurnArtifacts['list']>(),
    read: vi.fn<TurnArtifacts['read']>(),
    view: vi.fn<TurnArtifacts['view']>(),
  };
  const bridge = await createAntigravityQuestionBridge({
    invocation: {
      sessionId: randomUUID(),
      turnId: randomUUID(),
      invocationId: randomUUID(),
      artifacts,
    },
    emit: () => Promise.resolve(),
    signal: new AbortController().signal,
  });
  const client = new Client({ name: 'test', version: '1' });
  try {
    const { baseUrl, token } = bridge.nativeHookClientConfiguration;
    const server = bridge.configuration.mcpServers['specflow-artifacts']!;
    expect(server).toMatchObject({
      serverUrl: baseUrl + '/artifacts',
      enabledTools: ['publish_artifact', 'list_artifacts', 'read_artifact', 'view_artifact'],
    });
    expect(bridge.artifactPermissionRules).toContain('mcp(specflow-artifacts/publish_artifact)');
    await client.connect(
      new StreamableHTTPClientTransport(new URL(server.serverUrl), {
        requestInit: { headers: server.headers },
      }),
    );
    const input = { type: 'mermaid', title: 'Flow', content: 'x'.repeat(256 * 1024) };
    const publish = () => client.callTool({ name: 'publish_artifact', arguments: input });
    await expect(publish()).rejects.toThrow();
    expect(artifacts.publish).not.toHaveBeenCalled();
    bridge.activate();
    expect((await publish()).isError).toBeFalsy();
    expect(artifacts.publish).toHaveBeenCalledWith(input);

    const question = await fetch(baseUrl + '/mcp', {
      method: 'POST',
      headers: { authorization: token, 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    expect(question.status).toBe(413);
  } finally {
    await client.close();
    await bridge.close();
  }
});
