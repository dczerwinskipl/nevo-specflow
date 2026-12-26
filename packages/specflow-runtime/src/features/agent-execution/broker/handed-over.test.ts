import { describe, expect, it, vi } from 'vitest';

import { ArtifactLimits } from '@nevo/specflow-contracts/sessions';

import { SessionError } from '../../sessions/errors';
import {
  handedOverDocuments,
  type HandedOverArtifacts,
  type HandedOverVersion,
} from './handed-over';

const ID = '11111111-1111-4111-8111-111111111111';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

/** The artifacts of a fake Runtime: one version, published by another Session than the one that asks. */
function artifacts(stored: Partial<HandedOverVersion> & { text?: string } = {}) {
  const { text = '', ...rest } = stored;
  const version = vi.fn<HandedOverArtifacts['version']>(() =>
    Promise.resolve({
      type: 'html',
      title: 'Reschedule a visit',
      mediaType: 'text/html',
      sourceSessionId: 'session-earlier',
      content: Buffer.from(text),
      ...rest,
    }),
  );

  return { version };
}

const fileOf = async (stored: Parameters<typeof artifacts>[0], path: string) => {
  const [handedOver] = await handedOverDocuments(artifacts(stored), 'session-now', [
    `${ID}@2=${path}:ux`,
  ]);

  return handedOver!.document.content;
};

const refusal = (message: string) => ({ code: 'WORKFLOW_INPUT_INVALID', message });

describe('the artifacts a finish hands over', () => {
  it('reads each version for the Session of the Turn, and names the Session that published it', async () => {
    const port = artifacts({ text: '<p>Page</p>' });
    const reference = `artifact:${ID}@2=mocks/page.html:ux`;

    expect(
      await handedOverDocuments(port, 'session-now', [
        'https://example.test/1',
        `artifact:${ID}@2`,
        reference,
      ]),
    ).toEqual([
      {
        document: {
          reference,
          path: 'mocks/page.html',
          type: 'ux',
          content: Buffer.from('<p>Page</p>'),
          origin: { ref: `artifact:${ID}@2`, sessionId: 'session-earlier' },
          files: [],
        },
        artifact: { title: 'Reschedule a visit', version: 2 },
      },
    ]);
    expect(port.version.mock.calls).toEqual([['session-now', ID, 2]]);
  });

  it('makes a file the project can show by itself', async () => {
    expect(
      String(
        await fileOf({ text: '\ufeff<p>Page</p>', styles: Buffer.from('p{color:red}') }, 'a.html'),
      ),
    ).toBe('<!doctype html><meta charset="utf-8"><style>p{color:red}</style><p>Page</p>');
    expect(
      String(
        await fileOf(
          { type: 'mermaid', mediaType: 'text/vnd.mermaid', text: 'flowchart LR\n  a["```"]\n' },
          'flow.md',
        ),
      ),
    ).toBe('````mermaid\nflowchart LR\n  a["```"]\n````\n');
    expect(
      String(await fileOf({ type: 'markdown', mediaType: 'text/markdown', text: '# A' }, 'a.md')),
    ).toBe('# A');
    expect(
      await fileOf({ type: 'image', mediaType: 'image/png', content: PNG }, 'shot.PNG'),
    ).toEqual(PNG);
    expect(
      await fileOf({ type: 'image', mediaType: 'image/jpeg', content: PNG }, 'shot.jpeg'),
    ).toEqual(PNG);
  });

  it('brings the pictures of a page along as files, with who made them', async () => {
    const photo = {
      artifactId: '22222222-2222-4222-8222-222222222222',
      version: 1,
      title: "Zoë's café *(evening)* (pixabay 1)",
      mediaType: 'image/jpeg' as const,
      data: Buffer.from('jpeg'),
      credit: {
        source: 'Pixabay',
        page: 'https://pixabay.com/photos/1/',
        author: 'Ann [x](http://evil.test)',
        licence: 'CC BY 4.0',
        licencePage: 'https://creativecommons.org/licenses/by/4.0/',
      },
    };
    const own = {
      ...photo,
      artifactId: '33333333-3333-4333-8333-333333333333',
      title: 'Plan',
      mediaType: 'image/png' as const,
      data: PNG,
      credit: undefined,
    };
    const { credit: _credit, ...plan } = own;
    const reference = `artifact:${photo.artifactId}`;
    const stored = {
      text: `<img src="${reference}"><img src="${reference}@1"><img src="artifact:${own.artifactId}">`,
      styles: Buffer.from(`a{background:url(${reference})}`),
      pictures: [
        { ...photo, reference },
        { ...photo, reference: `${reference}@1` },
        { ...plan, reference: `artifact:${own.artifactId}` },
      ],
    };
    const handOver = async (path: string, toTask: boolean) => {
      const [handedOver] = await handedOverDocuments(
        artifacts(stored),
        'session-now',
        [`${ID}@2=${path}:ux`],
        { toTask },
      );

      return handedOver!.document;
    };

    const file = 'zoe-s-cafe-evening-pixabay-1-22222222.jpg';
    const document = await handOver('mocks/My page (1).html', false);
    const beside = 'My%20page%20%281%29-photos';
    expect(String(document.content)).toBe(
      `<!doctype html><meta charset="utf-8"><style>a{background:url(${beside}/${file})}</style><img src="${beside}/${file}"><img src="${beside}/${file}"><img src="${beside}/plan-33333333.png">`,
    );
    const session = { sessionId: 'session-earlier' };
    expect(document.files).toEqual([
      {
        path: `mocks/My page (1)-photos/${file}`,
        content: photo.data,
        origin: { ref: `${reference}@1`, ...session },
      },
      {
        path: 'mocks/My page (1)-photos/plan-33333333.png',
        content: PNG,
        origin: { ref: `artifact:${own.artifactId}@1`, ...session },
      },
      {
        path: 'mocks/My page (1)-photos/SOURCES.md',
        content: expect.any(Buffer) as Buffer,
        origin: { ref: `artifact:${ID}@2`, ...session },
      },
    ]);
    expect(String(document.files!.at(-1)!.content)).toBe(
      [
        '# Photographs of My page (1).html',
        '',
        'File, author, licence and page.',
        '',
        `- \`${file}\`: Ann \\[x\\](http://evil.test), [CC BY 4.0](<https://creativecommons.org/licenses/by/4.0/>), Pixabay: <https://pixabay.com/photos/1/>`,
        '',
      ].join('\n'),
    );

    // The folder of a Task holds no folders.
    const task = await handOver('page.html', true);
    expect(String(task.content)).toContain(`<img src="page-photos-${file}">`);
    expect(task.files!.map(({ path }) => path)).toEqual([
      `page-photos-${file}`,
      'page-photos-plan-33333333.png',
      'page-photos-SOURCES.md',
    ]);
  });

  const credit = { source: 'S', page: 'https://a.test/', author: 'Bo', licence: 'CC0' };
  const lineOf = (file: string) => `- \`${file}\`: Bo, CC0, S: <https://a.test/>`;
  const listOf = (...lines: string[]) =>
    ['# Photographs of page.html', '', 'File, author, licence and page.', '', ...lines, ''].join(
      '\n',
    );
  /** The registered files by path: their text, and the document that brought them. */
  const projectOf = (
    texts: Readonly<Record<string, string>>,
    broughtBy: Readonly<Record<string, string>>,
    changed: readonly string[] = [],
  ) => {
    const text = vi.fn((path: string) => Promise.resolve(texts[path]));

    return {
      text,
      documents: Object.keys({ ...texts, ...broughtBy }).map((path) => ({
        path,
        ...(path in broughtBy ? { broughtBy: broughtBy[path]! } : {}),
        changed: () => Promise.resolve(changed.includes(path)),
      })),
    };
  };

  /** What a hand-over of `ux/page.html` keeps of two photographs, and its list afterwards. */
  async function handOverAgain(
    stored: Parameters<typeof artifacts>[0],
    {
      list = listOf(lineOf('pool-11111111.jpg'), lineOf('quay-22222222.jpg')),
      texts = {},
      changed = [],
    }: {
      list?: string;
      texts?: Readonly<Record<string, string>>;
      changed?: readonly string[];
    } = {},
  ) {
    const project = projectOf(
      { ...texts, 'ux/page-photos/SOURCES.md': list, 'ux/page.html': 'pool quay' },
      Object.fromEntries(
        ['pool-11111111.jpg', 'quay-22222222.jpg', 'SOURCES.md'].map((file) => [
          `ux/page-photos/${file}`,
          'ux/page.html',
        ]),
      ),
      changed,
    );
    const [handedOver] = await handedOverDocuments(
      artifacts(stored),
      'session-now',
      [`${ID}@2=ux/page.html`],
      { toTask: false, files: () => Promise.resolve(project) },
    );
    const { files = [], uses = [] } = handedOver!.document;
    const written = files.find(({ path }) => path === 'ux/page-photos/SOURCES.md');

    return {
      uses: uses.map((path) => path.slice('ux/page-photos/'.length)),
      list: written && String(written.content),
      read: project.text.mock.calls.map(([path]) => path),
    };
  }

  it.each([
    ['an address', '<img src="page-photos/pool-11111111.jpg">'],
    ['an encoded address', '<img src="page-photos/pool%2D11111111.jpg?v=2">'],
    ['a template string', '<script>a=[`page-photos/pool-11111111.jpg`]</script>'],
    [
      'escaped quotes',
      String.raw`<script>a="<img src=\"page-photos/pool-11111111.jpg\">"</script>`,
    ],
    ['a list of its own', '<div data-photos="quay.jpg|page-photos/pool-11111111.jpg;b">'],
    ['a name without its extension', "<script>show('page-photos/' + 'POOL-11111111' + e)</script>"],
  ])('keeps a photograph a page still names in %s', async (_name, text) => {
    expect(await handOverAgain({ text })).toEqual({
      uses: ['pool-11111111.jpg'],
      list: listOf(lineOf('pool-11111111.jpg')),
      read: ['ux/page-photos/SOURCES.md'],
    });
  });

  it('adds new photographs to the list and leaves everything a person wrote in it', async () => {
    const reference = 'artifact:33333333-2222-4222-8222-222222222222@1';
    const picture = {
      reference,
      artifactId: '33333333-2222-4222-8222-222222222222',
      version: 1,
      title: 'New',
      mediaType: 'image/jpeg' as const,
      data: Buffer.from('jpeg'),
      credit,
    };
    const own = 'The licence of `garden` is paid.';
    const renamed = lineOf('garden-44444444.jpg');
    const list = ['# Ours', '', lineOf('pool-11111111.jpg'), renamed, '', own, ''];
    const stored = { text: `<img src="${reference}">`, pictures: [picture] };
    expect((await handOverAgain(stored, { list: list.join('\r\n') })).list).toBe(
      ['# Ours', '', renamed, lineOf('new-33333333.jpg'), '', own, ''].join('\r\n'),
    );

    // Without a photograph the list goes, unless somebody wrote in it or a line has another owner.
    expect((await handOverAgain({ text: '' })).list).toBeUndefined();
    expect((await handOverAgain({ text: '' }, { list: `${listOf()}${own}` })).list).toContain(own);
    expect((await handOverAgain({ text: '' }, { list: listOf(renamed) })).list).toContain(renamed);
    expect(
      await handOverAgain({ text: '' }, { changed: ['ux/page-photos/quay-22222222.jpg'] }),
    ).toMatchObject({ uses: ['quay-22222222.jpg'], list: listOf(lineOf('quay-22222222.jpg')) });
  });

  it('keeps a photograph another page of the project shows, or one of the same finish', async () => {
    const shows = 'page-photos/quay-22222222.jpg';
    const texts = { 'ux/b.html': `<img src="${shows}">`, 'ux/a.yaml': 'pool-11111111' };
    expect(await handOverAgain({ text: '' }, { texts })).toMatchObject({
      uses: ['quay-22222222.jpg'],
      read: ['ux/b.html', 'ux/page-photos/SOURCES.md'],
    });

    const port = artifacts();
    port.version.mockImplementation((_session, _id, version) =>
      Promise.resolve({
        type: 'html',
        title: 'Page',
        mediaType: 'text/html',
        sourceSessionId: 'session-earlier',
        content: Buffer.from(version === 2 ? `<img src="${shows}">` : ''),
      }),
    );
    const [page] = await handedOverDocuments(
      port,
      'session-now',
      [`${ID}@1=ux/page.html`, `${ID}@2=ux/b.html:ux`],
      {
        toTask: false,
        files: () => Promise.resolve(projectOf({}, { [`ux/${shows}`]: 'ux/page.html' })),
      },
    );
    expect(page!.document.uses).toEqual([`ux/${shows}`]);
  });

  it('keeps the files of a page that had another name before, and those in a Task', async () => {
    const handOver = async (brought: readonly string[], page: string, toTask: boolean) => {
      const list = brought.find((path) => path.endsWith('SOURCES.md'))!;
      const project = projectOf(
        { [list]: listOf(lineOf('pool-11111111.jpg'), lineOf('quay-22222222.jpg')) },
        Object.fromEntries(brought.map((path) => [path, page])),
      );
      const [handedOver] = await handedOverDocuments(
        artifacts({ text: '<img src="pool-11111111.jpg">' }),
        'session-now',
        [`${ID}@2=${page}`],
        { toTask, files: () => Promise.resolve(project) },
      );
      const { uses, files = [] } = handedOver!.document;

      return { uses, files: files.map(({ path, content }) => [path, String(content)]) };
    };

    for (const [beside, page, toTask] of [
      ['ux/old-photos/', 'ux/page.html', false],
      ['page-photos-', 'page.html', true],
    ] as const) {
      const brought = ['pool-11111111.jpg', 'quay-22222222.jpg', 'SOURCES.md'];
      expect(
        await handOver(
          brought.map((file) => `${beside}${file}`),
          page,
          toTask,
        ),
      ).toEqual({
        uses: [`${beside}pool-11111111.jpg`],
        files: [[`${beside}SOURCES.md`, listOf(lineOf('pool-11111111.jpg'))]],
      });
    }
  });

  it('writes the author and the licence of a photograph beside it', async () => {
    const image = { type: 'image', mediaType: 'image/jpeg', content: PNG } as const;
    const list = 'ux/quay.jpg.SOURCES.md';
    const filesOf = async (stored: Parameters<typeof artifacts>[0], earlier?: string) => {
      const [handedOver] = await handedOverDocuments(
        artifacts(stored),
        'session-now',
        [`${ID}@2=ux/quay.jpg:photo`],
        {
          toTask: false,
          files: () =>
            Promise.resolve(
              earlier === undefined
                ? projectOf({}, {})
                : projectOf({ [list]: earlier }, { [list]: 'ux/quay.jpg' }),
            ),
        },
      );

      return handedOver!.document.files!.map(({ path, content }) => [path, String(content)]);
    };

    const written = `# Photographs of quay.jpg\n\nFile, author, licence and page.\n\n${lineOf('quay.jpg')}\n`;
    expect(await filesOf({ ...image, credit })).toEqual([[list, written]]);
    expect(await filesOf(image)).toEqual([]);

    // Another photograph at the same path has another author; the note of a person stays.
    const earlier = `${written.replace('Bo', 'Ann')}\nPaid.\n`;
    const [[, again] = []] = await filesOf({ ...image, credit }, earlier);
    expect(again).toContain(`${lineOf('quay.jpg')}\n`);
    expect(again).toContain('\nPaid.\n');
    expect(again).not.toContain('Ann');
    expect(await filesOf(image, written)).toEqual([]);
  });

  it.each<[string, Parameters<typeof artifacts>[0], string, string]>([
    [
      'html',
      {},
      'page.md',
      'An HTML artifact becomes a file that ends with `.html`, not `page.md`.',
    ],
    [
      'a diagram',
      { type: 'mermaid', mediaType: 'text/vnd.mermaid' },
      'flow.mmd',
      'A Mermaid artifact becomes a file that ends with `.md`, not `flow.mmd`.',
    ],
    [
      'an image',
      { type: 'image', mediaType: 'image/jpeg' },
      'shot.png',
      'This image becomes a file that ends with `.jpg` or `.jpeg`, not `shot.png`.',
    ],
  ])('refuses %s under another extension', async (_name, stored, path, message) => {
    await expect(fileOf(stored, path)).rejects.toMatchObject(
      refusal(`${message} Nothing was written.`),
    );
  });

  it('says that the conversation has no such artifact, and hides no other failure', async () => {
    const port = artifacts();
    port.version.mockRejectedValueOnce(new SessionError('SESSION_RESOURCE_NOT_FOUND', 'Missing.'));
    const references = [`${ID}@9=page.html`];
    await expect(handedOverDocuments(port, 'session-now', references)).rejects.toMatchObject(
      refusal(
        `There is no artifact \`${ID}\` version \`9\` in this conversation or its Specification. \`list_artifacts\` shows them. Nothing was written.`,
      ),
    );

    const failure = new SessionError('SESSION_STORE_UNAVAILABLE', 'Closed.');
    port.version.mockRejectedValueOnce(failure);
    await expect(handedOverDocuments(port, 'session-now', references)).rejects.toBe(failure);
  });

  it('refuses a hand-over with a mistake in it instead of keeping it as text', async () => {
    const port = artifacts();
    await expect(
      handedOverDocuments(port, 'session-now', [`${ID}@1=a.html:ux`, `${ID}@2=page.html:UX`]),
    ).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
      message: expect.stringMatching(
        /^`\S+@2=page\.html:UX` does not .*`<artifact-id>@<version>=<path>\[:<type>\]`.* Nothing was written\.$/u,
      ) as string,
    });
    expect(port.version).not.toHaveBeenCalled();
  });

  it('refuses the same path twice and too many artifacts before it reads one', async () => {
    const port = artifacts();
    const many = Array.from(
      { length: ArtifactLimits.handedOver + 1 },
      (_, index) => `${ID}@1=page-${String(index)}.html`,
    );

    await expect(
      handedOverDocuments(port, 'session-now', [`${ID}@1=page.html`, `${ID}@2=page.html`]),
    ).rejects.toMatchObject(
      refusal('`page.html` is named twice; one artifact becomes one file. Nothing was written.'),
    );
    await expect(handedOverDocuments(port, 'session-now', many)).rejects.toMatchObject(
      refusal('One finish hands over at most 10 artifacts. Nothing was written.'),
    );
    expect(port.version).not.toHaveBeenCalled();
  });
});
