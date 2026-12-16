import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isBuiltinExcluded, parseNevoIgnore } from './exclusions';
import {
  MAX_TEXT_PREVIEW_BYTES,
  readWorkspaceFilePreview,
  readWorkspaceFileRaw,
} from './read-workspace-file';

const PNG_HEADER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe('workspace file exclusions', () => {
  it('excludes built-in sensitive files and internal runtime state', () => {
    expect(isBuiltinExcluded('.env')).toBe(true);
    expect(isBuiltinExcluded('.env.local')).toBe(true);
    expect(isBuiltinExcluded('apps/web/.env.production')).toBe(true);
    expect(isBuiltinExcluded('.hidden/.env')).toBe(true);
    expect(isBuiltinExcluded('.hidden/server.pem')).toBe(true);
    expect(isBuiltinExcluded('.hidden/.git/config')).toBe(true);
    expect(isBuiltinExcluded('.git/config')).toBe(true);
    expect(isBuiltinExcluded('nested/.git/HEAD')).toBe(true);
    expect(isBuiltinExcluded('config/secrets.json')).toBe(true);
    expect(isBuiltinExcluded('.npmrc')).toBe(true);
    expect(isBuiltinExcluded('sub/.netrc')).toBe(true);
    expect(isBuiltinExcluded('keys/id_rsa')).toBe(true);
    expect(isBuiltinExcluded('keys/id_ed25519')).toBe(true);
    expect(isBuiltinExcluded('certs/server.pem')).toBe(true);
    expect(isBuiltinExcluded('certs/server.key')).toBe(true);
    expect(isBuiltinExcluded('certs/app.pfx')).toBe(true);
    expect(isBuiltinExcluded('certs/app.p12')).toBe(true);
    expect(isBuiltinExcluded('.nevo/local/config.yaml')).toBe(true);
    expect(isBuiltinExcluded('.nevo/local/state/sessions.db')).toBe(true);
    expect(isBuiltinExcluded('.nevo/local/other/internal.txt')).toBe(true);
    expect(isBuiltinExcluded('.nevo/local/scratch/.env')).toBe(true);
    expect(isBuiltinExcluded('.nevo/local/scratch/key.pem')).toBe(true);
    expect(isBuiltinExcluded('.nevo/local/scratch/report.png')).toBe(false);
    expect(isBuiltinExcluded('.nevo/local/scratch/sample.svg')).toBe(false);
  });

  it('allows legitimate .nevo project and specification files', () => {
    expect(isBuiltinExcluded('.nevo/agent-instructions.md')).toBe(false);
    expect(isBuiltinExcluded('.nevo/config.yaml')).toBe(false);
    expect(isBuiltinExcluded('.nevo/specs/workspace-viewer/spec.md')).toBe(false);
  });

  it('matches case-insensitively on win32', () => {
    expect(isBuiltinExcluded('.ENV.Local', { caseInsensitive: true })).toBe(true);
    expect(isBuiltinExcluded('Certs/Server.PEM', { caseInsensitive: true })).toBe(true);
    expect(isBuiltinExcluded('.NEVO/Local/secret.yaml', { caseInsensitive: true })).toBe(true);
  });

  it('ignores negation rules in .nevoignore', () => {
    const patterns = parseNevoIgnore('!.env\n**/appsettings.Local.json\ndata/customers/\n', {
      caseInsensitive: false,
    });
    expect(patterns).not.toContain('!.env');
    expect(patterns).toContain('**/appsettings.Local.json');
    expect(patterns).toContain('data/customers/**');
  });
});

describe('readWorkspaceFilePreview and readWorkspaceFileRaw', () => {
  let root: string;
  let sibling: string;

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'nevo-ws-files-')));
    sibling = `${root}-sibling`;
    await mkdir(sibling, { recursive: true });
    await writeFile(join(sibling, 'secret.txt'), 'sibling-secret');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(sibling, { recursive: true, force: true });
  });

  it('reads source files, markdown, html/svg as text, and git-ignored screenshots', async () => {
    await mkdir(join(root, 'src', 'Services'), { recursive: true });
    await writeFile(join(root, 'src', 'Services', 'OrderService.cs'), 'class OrderService {}\n');
    await writeFile(join(root, '.gitignore'), 'screenshots/\n');
    await mkdir(join(root, 'screenshots'), { recursive: true });
    await writeFile(join(root, 'screenshots', 'home.png'), PNG_HEADER);
    await writeFile(join(root, 'page.html'), '<script>alert(1)</script>');
    await writeFile(join(root, 'icon.svg'), '<svg onload="alert(1)"></svg>');

    const cs = await readWorkspaceFilePreview(root, 'src/Services/OrderService.cs');
    expect(cs).toEqual({
      ok: true,
      file: {
        relativePath: 'src/Services/OrderService.cs',
        name: 'OrderService.cs',
        kind: 'text',
        mediaType: 'text/x-csharp',
        size: 22,
        tooLarge: false,
        text: 'class OrderService {}\n',
      },
    });

    const png = await readWorkspaceFilePreview(root, 'screenshots/home.png');
    expect(png).toEqual({
      ok: true,
      file: {
        relativePath: 'screenshots/home.png',
        name: 'home.png',
        kind: 'image',
        mediaType: 'image/png',
        size: PNG_HEADER.length,
        tooLarge: false,
      },
    });

    const html = await readWorkspaceFilePreview(root, 'page.html');
    expect(html.ok).toBe(true);
    if (html.ok) {
      expect(html.file.kind).toBe('text');
      expect(html.file.mediaType).toBe('text/plain');
    }

    const svg = await readWorkspaceFilePreview(root, 'icon.svg');
    expect(svg.ok).toBe(true);
    if (svg.ok) {
      expect(svg.file.kind).toBe('text');
      expect(svg.file.mediaType).toBe('text/plain');
    }
  });

  it('rejects spoofed images whose magic bytes do not match', async () => {
    await writeFile(join(root, 'fake.png'), '<svg>not a png</svg>');
    const result = await readWorkspaceFilePreview(root, 'fake.png');
    expect(result).toEqual({
      ok: true,
      file: {
        relativePath: 'fake.png',
        name: 'fake.png',
        kind: 'binary',
        mediaType: 'application/octet-stream',
        size: 20,
        tooLarge: false,
      },
    });
  });

  it('supports workspace-contained absolute paths and Windows separators', async () => {
    await mkdir(join(root, 'src'), { recursive: true });
    await writeFile(join(root, 'src', 'app.ts'), 'export const x = 1;\n');

    const abs = await readWorkspaceFilePreview(root, join(root, 'src', 'app.ts'));
    expect(abs.ok).toBe(true);
    if (abs.ok) {
      expect(abs.file.relativePath).toBe('src/app.ts');
    }

    const slashes = await readWorkspaceFilePreview(root, 'src\\app.ts');
    expect(slashes.ok).toBe(true);
  });

  it('rejects traversal, sibling prefix tricks, outside absolute paths, and reserved names', async () => {
    const traversal = await readWorkspaceFilePreview(root, '../secret.txt');
    expect(traversal).toMatchObject({ ok: false, code: 'WORKSPACE_FILE_ACCESS_DENIED' });

    const siblingAbs = await readWorkspaceFilePreview(root, join(sibling, 'secret.txt'));
    expect(siblingAbs).toMatchObject({ ok: false, code: 'WORKSPACE_FILE_ACCESS_DENIED' });

    const reserved = await readWorkspaceFilePreview(root, 'CON', { platform: 'win32' });
    expect(reserved).toMatchObject({ ok: false, code: 'WORKSPACE_FILE_INVALID_PATH' });

    const ads = await readWorkspaceFilePreview(root, 'src/app.ts:$DATA', { platform: 'win32' });
    expect(ads).toMatchObject({ ok: false, code: 'WORKSPACE_FILE_INVALID_PATH' });
  });

  it('rejects symbolic links and junctions escaping or inside the workspace', async () => {
    const linkPath = join(root, 'linked-secret.txt');
    let linkTarget: string | undefined;
    try {
      await symlink(join(sibling, 'secret.txt'), linkPath, 'file');
      linkTarget = 'linked-secret.txt';
    } catch {
      try {
        await symlink(sibling, join(root, 'linked-dir'), 'junction');
        linkTarget = 'linked-dir/secret.txt';
      } catch {
        // Neither symlink nor junction permitted in this unprivileged environment.
      }
    }

    if (linkTarget) {
      const res = await readWorkspaceFilePreview(root, linkTarget);
      expect(res).toMatchObject({ ok: false, code: 'WORKSPACE_FILE_ACCESS_DENIED' });
    }
  });

  it('enforces built-in exclusions and .nevoignore for both preview and raw download', async () => {
    await writeFile(join(root, '.env'), 'SECRET=123');
    await mkdir(join(root, '.nevo', 'local'), { recursive: true });
    await writeFile(join(root, '.nevo', 'local', 'state.json'), '{}');
    await mkdir(join(root, '.nevo', 'specs'), { recursive: true });
    await writeFile(join(root, '.nevo', 'specs', 'doc.md'), '# Spec');
    await writeFile(
      join(root, '.nevoignore'),
      '!.env\ndata/customers/\n**/appsettings.Local.json\n',
    );
    await mkdir(join(root, 'data', 'customers'), { recursive: true });
    await writeFile(join(root, 'data', 'customers', 'list.csv'), 'a,b\n');
    await mkdir(join(root, 'api'), { recursive: true });
    await writeFile(join(root, 'api', 'appsettings.Local.json'), '{}');

    expect(await readWorkspaceFilePreview(root, '.env')).toMatchObject({
      ok: false,
      code: 'WORKSPACE_FILE_ACCESS_DENIED',
    });
    expect(await readWorkspaceFileRaw(root, '.env')).toMatchObject({
      ok: false,
      code: 'WORKSPACE_FILE_ACCESS_DENIED',
    });
    expect(await readWorkspaceFilePreview(root, '.nevo/local/state.json')).toMatchObject({
      ok: false,
      code: 'WORKSPACE_FILE_ACCESS_DENIED',
    });
    await mkdir(join(root, '.nevo', 'local', 'scratch'), { recursive: true });
    await writeFile(join(root, '.nevo', 'local', 'scratch', '.env'), 'SECRET=1');
    await writeFile(join(root, '.nevo', 'local', 'scratch', 'report.png'), PNG_HEADER);
    await writeFile(join(root, '.nevo', 'local', 'scratch', 'sample.svg'), '<svg></svg>');

    expect(await readWorkspaceFilePreview(root, '.nevo/local/scratch/.env')).toMatchObject({
      ok: false,
      code: 'WORKSPACE_FILE_ACCESS_DENIED',
    });
    expect(await readWorkspaceFilePreview(root, '.nevo/local/scratch/report.png')).toMatchObject({
      ok: true,
      file: { kind: 'image', mediaType: 'image/png' },
    });
    expect(await readWorkspaceFilePreview(root, '.nevo/local/scratch/sample.svg')).toMatchObject({
      ok: true,
      file: { kind: 'text', mediaType: 'text/plain' },
    });
    expect(await readWorkspaceFilePreview(root, '.nevo/specs/doc.md')).toMatchObject({
      ok: true,
    });
    expect(await readWorkspaceFilePreview(root, 'data/customers/list.csv')).toMatchObject({
      ok: false,
      code: 'WORKSPACE_FILE_ACCESS_DENIED',
    });
    expect(await readWorkspaceFilePreview(root, 'api/appsettings.Local.json')).toMatchObject({
      ok: false,
      code: 'WORKSPACE_FILE_ACCESS_DENIED',
    });
  });

  it('returns tooLarge metadata without loading oversized text into preview', async () => {
    await writeFile(join(root, 'huge.log'), 'x'.repeat(MAX_TEXT_PREVIEW_BYTES + 10));
    const res = await readWorkspaceFilePreview(root, 'huge.log');
    expect(res).toEqual({
      ok: true,
      file: {
        relativePath: 'huge.log',
        name: 'huge.log',
        kind: 'text',
        mediaType: 'text/plain',
        size: MAX_TEXT_PREVIEW_BYTES + 10,
        tooLarge: true,
      },
    });
  });

  it('returns WORKSPACE_FILE_NOT_FOUND for deleted or missing files', async () => {
    const res = await readWorkspaceFilePreview(root, 'does/not/exist.ts');
    expect(res).toMatchObject({ ok: false, code: 'WORKSPACE_FILE_NOT_FOUND' });
  });
});
