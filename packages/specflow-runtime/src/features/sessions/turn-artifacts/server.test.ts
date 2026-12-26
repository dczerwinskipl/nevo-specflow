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
  view: vi.fn<TurnArtifacts['view']>(() =>
    Promise.resolve({
      artifact: { ...artifact, type: 'html', mediaType: 'text/html' },
      width: 390,
      height: 2400,
      theme: 'dark',
      parts: { from: 1, to: 2, of: 2 },
      report: 'The page is 2400 px high.',
      pictures: [
        { data: Buffer.from('first'), mediaType: 'image/png' },
        { data: Buffer.from('second'), mediaType: 'image/jpeg' },
      ],
    }),
  ),
  fetchImage: vi.fn<NonNullable<TurnArtifacts['fetchImage']>>(),
};
let client: Client;
async function connect(offered: TurnArtifacts = port) {
  const [near, far] = InMemoryTransport.createLinkedPair();
  await createArtifactToolServer(offered).connect(far);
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
  it('offers exactly five tools and says how a reference is shown', async () => {
    await connect();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([
      'publish_artifact',
      'list_artifacts',
      'read_artifact',
      'view_artifact',
      'fetch_image',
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

  it('answers a look with facts, the report and the pictures; a transcript keeps the facts', async () => {
    await connect();
    const input = { id: artifact.artifactId, width: 390 };
    const seen = await call('view_artifact', input);
    expect(port.view).toHaveBeenCalledWith(input, expect.any(AbortSignal));
    expect(seen.content.slice(1)).toEqual([
      { type: 'text', text: 'The page is 2400 px high.' },
      { type: 'image', data: Buffer.from('first').toString('base64'), mimeType: 'image/png' },
      { type: 'image', data: Buffer.from('second').toString('base64'), mimeType: 'image/jpeg' },
    ]);
    const kept = artifactToolOutput('view_artifact', seen.content);
    expect(kept).toBe(seen.content[0]!.text);
    expect(JSON.parse(kept)).toMatchObject({ width: 390, height: 2400, parts: '1-2 of 2' });
    expect(artifactToolResultSubject(kept)).toBe('Plan [draft]');
    expect(artifactToolOutput('view_artifact', JSON.stringify(seen))).toBe(
      'The result is not kept here.',
    );
  });

  it('offers no photographs to a Turn that may not use the web', async () => {
    await connect({ ...port, fetchImage: undefined });
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(4);
    expect(tools.map((tool) => tool.name)).not.toContain('fetch_image');
    await expect(client.callTool({ name: 'fetch_image' })).rejects.toThrow('Unknown');
  });

  it('answers a search with numbers and authors, and a photograph with its address', async () => {
    await connect();
    const credit = {
      source: 'Pixabay',
      page: 'https://pixabay.com/photos/1/',
      author: 'Ann',
      licence: 'Pixabay Content License',
    };
    port.fetchImage.mockResolvedValueOnce({
      source: 'Pixabay',
      photos: [{ id: 'pixabay:1', title: 'Lobby', width: 3000, height: 2000, credit }],
      sheet: { data: Buffer.from('sheet'), mediaType: 'image/jpeg' },
      more: true,
      remarks: ['A remark.'],
    });
    const input = { query: 'hotel lobby' };
    const found = await call('fetch_image', input);
    expect(port.fetchImage).toHaveBeenCalledWith(input, expect.any(AbortSignal));
    expect(found.content[0]!.text).toContain(
      '1. pixabay:1, 3000 x 2000, "Lobby", by Ann, Pixabay Content License',
    );
    expect(found.content[0]!.text).toContain('A remark.');
    expect(found.content[1]).toMatchObject({ type: 'image', mimeType: 'image/jpeg' });
    expect(artifactToolSubject(input)).toBe('hotel lobby');
    expect(artifactToolOutput('fetch_image', found.content)).toBe('1 photograph from Pixabay.');

    port.fetchImage.mockResolvedValueOnce({
      artifact: { ...artifact, type: 'image', mediaType: 'image/jpeg', credit },
      width: 1600,
      height: 1067,
    });
    const fetched = await call('fetch_image', { photo: 'pixabay:1' });
    expect(fetched.content[1]!.text).toContain(`artifact:${artifact.artifactId}@2.`);
    expect(fetched.content[1]!.text).toContain('by Ann, Pixabay Content License');
    const kept = artifactToolOutput('fetch_image', fetched.content);
    expect(JSON.parse(kept)).toMatchObject({ width: 1600, height: 1067 });
    expect(artifactToolResultSubject(kept)).toBe('Plan [draft]');
  });

  it('names the pictures a page does not show before the reference', async () => {
    await connect();
    port.publish.mockResolvedValueOnce({ ...artifact, missingPictures: ['artifact:x: gone'] });
    const text = (await call('publish_artifact')).content[0]!.text!;
    expect(text).toContain('- artifact:x: gone');
    expect(text.split('\n').at(-1)).toMatch(/^!\[Plan/u);
  });

  it('stops a look with its call', async () => {
    await connect();
    const stop = new AbortController();
    const stopped = Promise.withResolvers<void>();
    port.view.mockImplementationOnce((_input, cancelled) => {
      cancelled!.addEventListener('abort', () => {
        stopped.resolve();
      });
      stop.abort();

      return new Promise(() => undefined);
    });
    await expect(
      client.callTool({ name: 'view_artifact' }, undefined, { signal: stop.signal }),
    ).rejects.toThrow();
    await stopped.promise;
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
