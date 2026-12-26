import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { ArtifactVersion } from '@nevo/specflow-contracts/sessions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionError } from '../errors';
import type { TurnArtifacts } from './port';
import { createArtifactToolServer } from './server';
import {
  artifactToolInput,
  artifactToolOutput,
  artifactToolResultSubject,
  artifactToolSubject,
} from './tools';

const artifact: ArtifactVersion = {
  artifactId: '00000000-0000-4000-8000-000000000001',
  type: 'markdown',
  title: 'Plan [draft]',
  version: 2,
  mediaType: 'text/markdown',
  bytes: 9,
  createdAt: '2026-01-01T00:00:00.000Z',
};
const port = {
  publish: vi.fn<TurnArtifacts['publish']>(() => Promise.resolve(artifact)),
  list: vi.fn<TurnArtifacts['list']>(() => Promise.resolve([artifact])),
  read: vi.fn<TurnArtifacts['read']>(() =>
    Promise.resolve({ artifact, data: Buffer.from('# Content'), hasStyles: false, offset: 0 }),
  ),
};
let client: Client;
async function connect() {
  const [near, far] = InMemoryTransport.createLinkedPair();
  await createArtifactToolServer(port).connect(far);
  client = new Client({ name: 'test', version: '1' });
  await client.connect(near);
}

afterEach(async () => {
  await client.close();
  vi.clearAllMocks();
});

const call = async (name: string, input: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: input })) as {
    isError?: boolean;
    content: { type: string; text?: string; data?: string }[];
  };

describe('artifact tools', () => {
  it('offers exactly three tools and says how a reference is shown', async () => {
    await connect();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([
      'publish_artifact',
      'list_artifacts',
      'read_artifact',
    ]);
    expect(tools[0]!.description).toMatch(/no project file.*Plan/s);
    expect(tools[0]!.description).toMatch(/final answer, on a line of its own/);
    // An agent that loads tools only when it wants one decides by this alone.
    expect(client.getInstructions()).toMatch(/inside your answer.*Plan/s);
    await expect(client.callTool({ name: 'delete_artifact' })).rejects.toThrow('Unknown');
  });

  it('answers with a reference, a list and the content; a transcript keeps no content', async () => {
    await connect();
    const input = { type: 'markdown', title: 'Plan', content: '# Content' };
    const reference = String.raw`![Plan \[draft\]](artifact:${artifact.artifactId}@2)`;
    const published = await call('publish_artifact', input);
    expect(published.content[0]!.text!.split('\n').at(-1)).toBe(reference);
    expect(port.publish).toHaveBeenCalledWith(input);
    expect(artifactToolInput(input)).toBe('{"type":"markdown","title":"Plan","contentBytes":9}');
    expect(artifactToolSubject({ title: ` ${'a'.repeat(5000)}\nb` })).toBe('a'.repeat(120));
    expect(artifactToolOutput('publish_artifact', published.content)).toContain(reference);

    const listed = await call('list_artifacts');
    expect(listed.content[0]!.text!.split('\n').at(-1)).toBe(
      `${artifact.artifactId}, version 2, markdown, text/markdown, 9 bytes: ${reference}`,
    );
    expect(artifactToolOutput('list_artifacts', listed.content)).toBe('Artifacts: 1');

    const read = await call('read_artifact', { id: artifact.artifactId });
    expect(read.content[1]!.text).toContain(reference);
    expect(read.content[2]!.text).toBe('# Content');
    expect(artifactToolOutput('read_artifact', read.content)).toBe(read.content[0]!.text);
    // The result names what the input did not: a correction, a read.
    for (const [tool, { content }] of [
      ['publish_artifact', published],
      ['read_artifact', read],
    ] as const) {
      expect(artifactToolResultSubject(artifactToolOutput(tool, content))).toBe('Plan [draft]');
    }

    expect(artifactToolResultSubject('Artifacts: 1')).toBeUndefined();
    // An adapter may give the whole result as one text, also as one line of JSON.
    const texts = read.content.map((block) => block.text);
    for (const whole of [texts.join('\n'), texts.join(' '), JSON.stringify(read)]) {
      expect(artifactToolOutput('read_artifact', whole)).not.toContain('# Content');
    }

    expect(read.content[1]!.text).not.toContain('style file');
    const page = { ...artifact, type: 'html' as const, mediaType: 'text/html' as const };
    port.read.mockResolvedValueOnce({
      artifact: page,
      data: Buffer.from('<p>'),
      hasStyles: true,
      offset: 0,
    });
    expect((await call('read_artifact')).content[1]!.text).toContain('style file');

    const long = Buffer.from('x' + 'ł'.repeat(100 * 1024));
    port.read.mockResolvedValueOnce({ artifact, data: long, hasStyles: false, offset: 0 });
    const cut = (await call('read_artifact')).content.slice(2).map((block) => block.text!);
    const next = 48 * 1024 - 1;
    expect(cut[0]).toContain(`offset ${String(next)}`);
    expect(cut[1]).toBe('x' + 'ł'.repeat(24 * 1024 - 1));
    // Read on from there, the parts are the whole text; an offset inside a character starts with it.
    const rest = long.length - 10 * 1024;
    port.read.mockResolvedValueOnce({ artifact, data: long, hasStyles: false, offset: rest + 1 });
    const end = (await call('read_artifact')).content.slice(2).map((block) => block.text!);
    expect(end[0]).toContain(`bytes ${String(rest)} to ${String(long.length)}`);
    expect(end[1]).toBe('ł'.repeat(5 * 1024));
    port.read.mockResolvedValueOnce({
      artifact,
      data: long,
      hasStyles: false,
      offset: long.length,
    });
    expect(await call('read_artifact')).toMatchObject({ isError: true });

    const image = { ...artifact, type: 'image' as const, mediaType: 'image/png' as const };
    port.read.mockResolvedValueOnce({
      artifact: image,
      data: Buffer.from('png'),
      hasStyles: false,
      offset: 0,
    });
    expect((await call('read_artifact')).content[2]).toMatchObject({ type: 'image' });
    port.read.mockResolvedValueOnce({
      artifact: image,
      data: Buffer.alloc(256 * 1024 + 1),
      hasStyles: false,
      offset: 0,
    });
    expect((await call('read_artifact')).content[2]).toMatchObject({ type: 'text' });
  });

  it('gives a refusal to the agent as an error of the tool, and no internal reason', async () => {
    await connect();
    port.publish.mockRejectedValueOnce(new SessionError('SESSION_INPUT_INVALID', 'Give a title.'));
    expect(await call('publish_artifact')).toMatchObject({
      isError: true,
      content: [{ text: 'Give a title.' }],
    });
    port.publish.mockRejectedValueOnce(new Error('ENOSPC internal'));
    const failed = await call('publish_artifact');
    expect(failed.isError).toBe(true);
    expect(failed.content[0]!.text).not.toContain('ENOSPC');
  });
});
