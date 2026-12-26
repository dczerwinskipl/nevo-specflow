import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArtifactLimits, type ArtifactVersion } from '@nevo/specflow-contracts/sessions';
import { PictureRefusal, type PagePictures } from '../page-pictures';
import { PhotoRefusal, type Photos } from '../photos';
import { createArtifacts, type Artifacts } from './artifacts';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(8),
]);
const SVG = '<?xml version="1.0"?>\n<!-- icon -->\n<svg xmlns="http://www.w3.org/2000/svg"/>';
/** As drawing programs export it: the doctype declares entities. */
const DRAWN =
  '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "svg11.dtd" [\n  <!ENTITY ns_svg "http://www.w3.org/2000/svg">\n]>\n<svg xmlns="&ns_svg;"/>';
const artifactId = '00000000-0000-4000-8000-000000000001';

let root = '';
let workspace = '';
let directory = '';
/** The digests the store names; each publication adds its own. */
let digests: string[] = [];
let stylesDigest: string | undefined;
/** What the last publication said of itself. */
let latest: object = {};
let beforeRow: () => Promise<void> = () => Promise.resolve();
let artifacts: Artifacts;
const take = vi.fn<PagePictures['take']>();
const photos = { search: vi.fn<Photos['search']>(), fetch: vi.fn<Photos['fetch']>() };

/** The store of these tests keeps digests only: its own rules have their own test. */
async function call(command: { op: string } & Record<string, unknown>): Promise<unknown> {
  if (command.op === 'artifact-digests') {
    return digests;
  }

  if (command.op === 'artifacts') {
    return digests;
  }

  if (command.op === 'artifact') {
    return {
      artifact: { ...latest, artifactId },
      digest: digests.at(-1),
      stylesDigest,
      pictures: [],
    };
  }

  await beforeRow();
  const { content, publication } = command as unknown as {
    content: { digest: string; bytes: number; mediaType: string; stylesDigest?: string };
    publication: { type: string; title: string };
  };
  digests.push(content.digest);
  stylesDigest = content.stylesDigest;
  latest = { type: publication.type, mediaType: content.mediaType };

  return {
    ...publication,
    artifactId,
    version: 1,
    bytes: content.bytes,
    mediaType: content.mediaType,
  };
}

const running = new AbortController();
const turn = (ended: AbortSignal = running.signal, checkout: string | undefined = workspace) =>
  artifacts.forTurn({
    sessionId: 'session',
    turnId: 'turn',
    invocationId: 'invocation',
    ...(checkout ? { workspace: checkout } : {}),
    ended,
  });
const publish = (input: object) => turn().publish(input);
const refusal = (input: object): Promise<string> =>
  publish(input).then(
    (published) => `published ${published.mediaType}`,
    (error: Error) => error.message,
  );

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nevo-artifacts-'));
  workspace = join(root, 'checkout');
  directory = join(root, 'artifacts');
  await mkdir(workspace);
  digests = [];
  beforeRow = () => Promise.resolve();
  artifacts = createArtifacts({
    sessionStore: () => ({ call: <T>(command: object) => call(command as never) as Promise<T> }),
    directory,
    pictures: { take },
    photos,
  });
  take.mockReset();
  photos.search.mockReset();
  photos.fetch.mockReset();
});
afterEach(() => rm(root, { recursive: true, force: true }));

it('reads, lists and looks after what the same Turn began to publish before', async () => {
  const row = Promise.withResolvers<void>();
  beforeRow = () => row.promise;
  const agent = turn();
  take.mockRejectedValue(new PictureRefusal('No browser.'));
  const publication = agent.publish({ type: 'html', title: 'Card', content: '<p>New</p>' });
  const read = agent.read({ id: artifactId });
  const view = agent.view({ id: artifactId }).catch(() => undefined);
  const refused = agent.publish({ type: 'html' }).catch(() => 'refused');
  const list = agent.list();
  expect(await refused).toBe('refused');
  row.resolve();
  await publication;
  expect((await read).data.toString()).toBe('<p>New</p>');
  await view;
  expect(take.mock.calls[0]![0].document.body).toContain('<p>New</p>');
  expect(await list).toHaveLength(1);
});

describe('artifacts', () => {
  it('copies what it publishes and reads it back', async () => {
    const path = join(workspace, 'shot.png');
    await writeFile(path, PNG);
    expect(await publish({ type: 'image', title: ' Shot ', path })).toMatchObject({
      title: 'Shot',
      mediaType: 'image/png',
      bytes: PNG.length,
    });
    await rm(path);
    expect((await turn().read({ id: artifactId })).data).toEqual(PNG);
    expect(await (await artifacts.read('session', artifactId)).content()).toEqual(PNG);
    expect((await artifacts.version('session', artifactId, 1)).content).toEqual(PNG);

    await writeFile(join(workspace, 'notes.md'), '# Notes');
    for (const [input, mediaType] of [
      [{ type: 'markdown', path: 'notes.md' }, 'text/markdown'],
      [{ type: 'mermaid', content: 'flowchart LR\n  a --> b' }, 'text/vnd.mermaid'],
      [{ type: 'image', content: SVG }, 'image/svg+xml'],
      [{ type: 'image', content: DRAWN }, 'image/svg+xml'],
    ] as const) {
      expect(await publish({ title: 'Any', ...input })).toMatchObject({ mediaType });
    }
  });

  it('refuses input that is not what it says, with the reason', async () => {
    await writeFile(join(workspace, 'fake.png'), 'not an image');
    await writeFile(join(workspace, 'page.svg'), '<html></html>');
    await writeFile(
      join(workspace, 'huge.png'),
      Buffer.concat([PNG, Buffer.alloc(ArtifactLimits.imageBytes)]),
    );
    const title = 'Any';
    for (const [input, reason] of [
      [{ type: 'markdown', title, content: 'a', path: 'b' }, 'exactly one'],
      [{ type: 'markdown', title }, 'exactly one'],
      [{ type: 'markdown', title: 'a\nb', content: 'a' }, 'one line'],
      [{ type: 'markdown', title: 'a'.repeat(121), content: 'a' }, '120'],
      [{ type: 'markdown', title, content: ' \n' }, 'empty'],
      [{ type: 'markdown', title, content: 'a', sessionId: 'other' }, 'Invalid input'],
      [{ type: 'image', title, content: '<html></html>' }, 'not an SVG'],
      [{ type: 'image', title, path: 'page.svg' }, 'not an SVG'],
      [{ type: 'image', title, path: 'fake.png' }, 'extension'],
      [{ type: 'image', title, path: 'huge.png' }, '10 MiB'],
      [{ type: 'markdown', title, path: 'fake.md' }, 'cannot be published'],
      [{ type: 'markdown', title, content: 'a'.repeat(ArtifactLimits.textBytes + 1) }, '256 KiB'],
    ] as const) {
      expect(await refusal(input)).toContain(reason);
    }

    expect(digests).toEqual([]);
  });

  it('publishes HTML with a copy of its style file, and nothing that comes by address', async () => {
    const type = 'html';
    const title = 'Any';
    const page = '<button>Save</button><script>let src = 1</script>';
    const styles = 'tokens.css';
    await writeFile(join(workspace, styles), 'body{color:red}');
    expect(await publish({ type, title, content: page, styles })).toMatchObject({
      mediaType: 'text/html',
      bytes: page.length,
    });
    await rm(join(workspace, styles));
    const stored = await artifacts.read('session', artifactId);
    expect(String(await stored.content())).toBe(page);
    expect(String((await stored.html()).styles)).toBe('body{color:red}');
    // The agent reads the content alone, from where it asks, and learns of the style file.
    expect(await turn().read({ id: artifactId, offset: 8 })).toMatchObject({
      data: Buffer.from(page),
      hasStyles: true,
      offset: 8,
    });

    await writeFile(join(workspace, 'closing.css'), 'a{}</STYLE><script>');
    await writeFile(join(workspace, 'huge.css'), 'a'.repeat(ArtifactLimits.textBytes + 1));
    for (const [input, reason] of [
      [{ content: '<script type="module"\n src="https://a.test/x.js"></script>' }, 'by address'],
      [{ content: '<link href=//a.test/x.css rel="preload stylesheet">' }, 'by address'],
      [{ content: 'a'.repeat(ArtifactLimits.textBytes + 1) }, '256 KiB'],
      [{ content: page, styles: 'dist/styles.css' }, 'build it first, or publish without styles'],
      [{ content: page, styles: 'closing.css' }, '</style'],
      [{ content: page, styles: 'huge.css' }, '256 KiB'],
      [{ content: page, styles: 'notes.md' }, '.css'],
      [{ content: page, styles: '../outside.css' }, 'cannot be published'],
      [{ type: 'markdown', content: page, styles }, 'Only html'],
    ] as const) {
      expect(await refusal({ type, title, ...input })).toContain(reason);
    }

    // Any other link stays.
    expect(await refusal({ type, title, content: '<link rel=icon href="data:,">' })).toContain(
      'published',
    );
  });

  it('searches for photographs in the words of the agent alone, and says once how to add a key', async () => {
    const found = {
      source: 'Wikimedia Commons',
      photos: [],
      more: false,
      remarks: ['A remark.'],
      missingKey: 'PHOTO_KEY',
    };
    photos.search.mockResolvedValue(found);
    const agent = turn();
    const first = await agent.fetchImage!({ query: ' hotel \n lobby ', orientation: 'portrait' });
    expect(photos.search.mock.calls[0]![0]).toEqual({
      query: 'hotel lobby',
      page: 1,
      orientation: 'portrait',
    });
    expect(first).not.toHaveProperty('missingKey');
    expect(first).toMatchObject({
      remarks: [expect.stringMatching(/PHOTO_KEY=<key> in \.nevo\/local\/\.env/), 'A remark.'],
    });
    expect(await agent.fetchImage!({ query: 'pool' })).toMatchObject({ remarks: ['A remark.'] });

    for (const [input, reason] of [
      [{}, 'exactly one of query and photo'],
      [{ query: '  ' }, 'exactly one of query and photo'],
      [{ query: 'a', photo: 'pixabay:1' }, 'only with width'],
      [{ query: 'a', width: 800 }, 'width goes only with photo'],
      [{ photo: 'https://a.test/x.jpg' }, '/photo'],
      [{ photo: 'pixabay:1', width: 4000 }, '/width'],
      [{ query: 'a', url: 'https://a.test/x.jpg' }, 'Invalid input'],
    ] as const) {
      await expect(agent.fetchImage!(input)).rejects.toThrow(reason);
    }

    photos.search.mockRejectedValue(new PhotoRefusal('Too slow.'));
    await expect(agent.fetchImage!({ query: 'a' })).rejects.toMatchObject({
      code: 'CAPABILITY_UNSUPPORTED',
      message: 'Too slow.',
    });
    // Without the web there is no such tool.
    const offline = artifacts.forTurn({
      sessionId: 'session',
      turnId: 'turn',
      invocationId: 'invocation',
      webAllowed: false,
      ended: running.signal,
    });
    expect(offline).not.toHaveProperty('fetchImage');
  });

  it('bounds the photographs of a Turn', async () => {
    photos.search.mockResolvedValue({ source: 'Pixabay', photos: [], more: false, remarks: [] });
    const agent = turn();
    for (let asked = 0; asked < ArtifactLimits.photoSearchesPerTurn; asked += 1) {
      await agent.fetchImage!({ query: 'a' });
    }

    await expect(agent.fetchImage!({ query: 'a' })).rejects.toMatchObject({
      code: 'SESSION_PAYLOAD_TOO_LARGE',
    });
  });

  it('reads a path only under the workspace file rules', async () => {
    const outside = join(root, 'outside');
    await mkdir(outside);
    await writeFile(join(outside, 'secret.md'), 'secret');
    await writeFile(join(workspace, '.env'), 'KEY=value');
    // A junction needs no privilege on Windows.
    await symlink(outside, join(workspace, 'linked'), 'junction');
    const type = 'markdown';
    for (const path of [
      '../outside/secret.md',
      join(outside, 'secret.md'),
      'linked/secret.md',
      '.env',
    ]) {
      expect(await refusal({ type, title: 'Any', path })).toContain('cannot be published');
    }

    await expect(
      turn(running.signal, '').publish({ type, title: 'Any', path: 'a.md' }),
    ).rejects.toMatchObject({ code: 'SESSION_INPUT_INVALID' });
  });

  it('refuses everything once the Turn ended, also a publication under way', async () => {
    const ended = new AbortController();
    const port = turn(ended.signal);
    const publication = port.publish({ type: 'markdown', title: 'Any', content: 'text' });
    ended.abort();
    const refused = { code: 'TURN_CONFLICT' };
    await expect(publication).rejects.toMatchObject(refused);
    await expect(port.list()).rejects.toMatchObject(refused);
    await expect(port.read({ id: artifactId })).rejects.toMatchObject(refused);
    await expect(port.view({ id: artifactId })).rejects.toMatchObject(refused);
    expect(digests).toEqual([]);
  });

  it('sweeps content no version names, and never that of a publication under way', async () => {
    await publish({ type: 'markdown', title: 'Kept', content: 'kept' });
    await writeFile(join(directory, 'left.tmp'), 'left');
    let written = (): void => undefined;
    let record = (): void => undefined;
    const reached = new Promise<void>((resolve) => (written = resolve));
    beforeRow = () => {
      written();

      return new Promise((resolve) => (record = resolve));
    };

    const publication: Promise<ArtifactVersion> = publish({
      type: 'markdown',
      title: 'New',
      content: 'new',
    });
    await reached;
    const sweep = artifacts.sweep();
    record();
    await Promise.all([publication, sweep]);
    expect((await readdir(directory)).sort()).toEqual([...digests].sort());
    expect(digests).toHaveLength(2);

    // A refused publication leaves no content behind.
    beforeRow = () => Promise.reject(new Error('refused'));
    await expect(
      publish({ type: 'markdown', title: 'Refused', content: 'refused' }),
    ).rejects.toThrow('refused');
    expect(await readdir(directory)).toHaveLength(2);

    // The last Session is gone: so is its content, with the same answer as for any other artifact.
    const port = turn();
    const gone = digests.splice(0);
    await artifacts.sweep();
    expect(await readdir(directory)).toEqual([]);
    digests = gone;
    await expect(port.read({ id: artifactId })).rejects.toMatchObject({
      code: 'SESSION_RESOURCE_NOT_FOUND',
    });
  });

  it('draws the same document as the frame of the application, with its styles and headers', async () => {
    await writeFile(join(workspace, 'tokens.css'), 'body{color:red}');
    await publish({ type: 'html', title: 'Page', content: '<h1>Rooms</h1>', styles: 'tokens.css' });
    const report = {
      height: 5000,
      contentWidth: 500,
      tooWide: [{ name: 'table "Prices"', size: 500 }],
      scrolling: [{ name: 'div "Rows"', size: 900 }],
      brokenImages: ['"Hotel" data:'],
      left: true,
      scriptError: 'x is not defined',
    };
    const picture = { data: PNG, mediaType: 'image/png' as const };
    take.mockResolvedValueOnce({
      report,
      sizedByWindow: true,
      notes: ['Step 0 clicked "Menu bar"'],
      parts: 6,
      pictures: [picture, picture],
      failedStep: { step: 1, reason: 'Nothing says "Menu".', found: ['Book', 'Call'] },
    });
    const steps = [{ click: 'Menu' }];
    const view = await turn().view({ id: artifactId, width: 390, theme: 'dark', part: 2, steps });
    const [asked] = take.mock.calls[0]!;
    expect(asked).toMatchObject({
      width: 390,
      height: 844,
      theme: 'dark',
      area: 'page',
      part: 2,
      steps,
    });
    expect(asked.document.body).toContain('body{color:red}</style><h1>Rooms</h1>');
    expect(asked.document.headers['Content-Security-Policy']).toContain("default-src 'none'");
    expect(view).toMatchObject({ height: 5000, parts: { from: 2, to: 3, of: 6 } });
    for (const line of [
      'Step 1 failed',
      'clicked "Menu bar"',
      '"Book", "Call"',
      'left for another address',
      'x is not defined',
      'Images that did not load: "Hotel"',
      '500 px wide in a frame of 390 px',
      '- table "Prices": 500 px',
      '- div "Rows": 900 px',
      'parts 2 to 3 of 6',
      'with part 4',
      '100vh',
    ]) {
      expect(view.report).toContain(line);
    }

    take.mockResolvedValueOnce({
      report: { ...report, height: 700, contentWidth: 1440, brokenImages: [], scrolling: [] },
      sizedByWindow: false,
      notes: [],
      parts: 1,
      pictures: [picture],
    });
    await publish({ type: 'image', title: 'Icon', content: SVG });
    expect(await turn().view({ id: artifactId })).toMatchObject({ width: 1440, theme: 'light' });
    expect(take.mock.lastCall![0]).toMatchObject({ height: 900 });
    expect(take.mock.lastCall![0].document.body).toContain('src="data:image/svg+xml;base64,');
  });

  it('refuses a look at what has no page, a wrong input, and passes on why there is no picture', async () => {
    const id = artifactId;
    const refusedLook = (input: object) =>
      turn()
        .view(input)
        .then(
          () => 'seen',
          (error: Error) => error.message,
        );
    for (const [type, content] of [
      ['mermaid', 'flowchart LR\n  a --> b'],
      ['markdown', '# Notes'],
    ]) {
      await publish({ type, title: 'Any', content });
      expect(await refusedLook({ id })).toContain('Only html and image');
    }

    await publish({ type: 'image', title: 'Icon', content: SVG });
    expect(await refusedLook({ id, steps: [{ click: 'a' }] })).toContain('no steps');
    await publish({ type: 'html', title: 'Page', content: '<h1>Rooms</h1>' });
    for (const [input, reason] of [
      [{ id, width: 200 }, '/width'],
      [{ id, theme: 'blue' }, '/theme'],
      [{ id, steps: [{ click: 'a', fill: 'b' }] }, '/steps'],
      [{ id, steps: [{ fill: 'b' }] }, '/steps'],
      [{ id, steps: Array(11).fill({ click: 'a' }) }, '/steps'],
      [{ id, area: 'screen', part: 2 }, 'Only area "page"'],
      [{ id, path: 'x' }, 'Invalid input'],
    ] as const) {
      expect(await refusedLook(input)).toContain(reason);
    }

    expect(take).not.toHaveBeenCalled();
    take.mockRejectedValueOnce(new PictureRefusal('There is no browser.'));
    await expect(turn().view({ id })).rejects.toMatchObject({
      code: 'CAPABILITY_UNSUPPORTED',
      message: 'There is no browser.',
    });

    // The Turn, and the call alone, stop a look.
    const ended = new AbortController();
    const cancelled = new AbortController();
    take.mockImplementation(() => Promise.reject(new PictureRefusal('stopped')));
    await expect(turn(ended.signal).view({ id }, cancelled.signal)).rejects.toThrow('stopped');
    const stop = take.mock.lastCall![1];
    expect(stop.aborted).toBe(false);
    cancelled.abort();
    expect(stop.aborted).toBe(true);
  });
});
