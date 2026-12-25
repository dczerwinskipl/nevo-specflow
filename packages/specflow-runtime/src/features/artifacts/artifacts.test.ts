import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArtifactLimits, type ArtifactVersion } from '@nevo/specflow-contracts/sessions';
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
let beforeRow: () => Promise<void> = () => Promise.resolve();
let artifacts: Artifacts;

/** The store of these tests keeps digests only: its own rules have their own test. */
async function call(command: { op: string } & Record<string, unknown>): Promise<unknown> {
  if (command.op === 'artifact-digests') {
    return digests;
  }

  if (command.op === 'artifact') {
    return { artifact: { artifactId }, digest: digests.at(-1) };
  }

  await beforeRow();
  const { content, publication } = command as unknown as {
    content: { digest: string; bytes: number; mediaType: string };
    publication: { type: string; title: string };
  };
  digests.push(content.digest);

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
  });
});
afterEach(() => rm(root, { recursive: true, force: true }));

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
      [{ type: 'html', title, content: '<p>' }, 'HTML'],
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
});
