export interface WorkspaceFileReference {
  readonly path: string;
  readonly line?: number;
  readonly endLine?: number;
  readonly column?: number;
}

const NEVO_FILE_FRAGMENT_PREFIX = '#nevo-workspace-file=';

const EXTERNAL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const ALLOWED_EXTERNAL_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:']);

const KNOWN_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'mts',
  'cts',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'cs',
  'py',
  'rb',
  'go',
  'rs',
  'java',
  'kt',
  'swift',
  'c',
  'h',
  'cpp',
  'hpp',
  'php',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'sql',
  'css',
  'scss',
  'less',
  'json',
  'jsonc',
  'yaml',
  'yml',
  'xml',
  'md',
  'mdx',
  'txt',
  'log',
  'csv',
  'tsv',
  'html',
  'htm',
  'svg',
  'toml',
  'ini',
  'cfg',
  'conf',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'pdf',
  'zip',
  'wasm',
  'env',
  'pem',
  'key',
]);

const KNOWN_FILENAMES = new Set([
  'dockerfile',
  'makefile',
  'readme',
  'license',
  'changelog',
  '.gitignore',
  '.nevoignore',
  '.editorconfig',
  '.npmrc',
  '.netrc',
  '.env',
]);

function parseLineSuffix(raw: string): {
  path: string;
  line?: number;
  endLine?: number;
  column?: number;
} {
  // Match #L42-L50 or #L42 or #L42C10
  const hashMatch = /^(.*)#L(\d+)(?:(?:-L?(\d+))|(?:C(\d+)))?$/i.exec(raw);
  if (hashMatch) {
    const line = Number(hashMatch[2]);
    const endLine = hashMatch[3] ? Number(hashMatch[3]) : undefined;
    const column = hashMatch[4] ? Number(hashMatch[4]) : undefined;

    return {
      path: hashMatch[1]!,
      line,
      ...(endLine !== undefined && endLine >= line ? { endLine } : {}),
      ...(column !== undefined ? { column } : {}),
    };
  }

  // Match :42:10 or :42-50 or :42 at the end (avoiding Windows drive C:\...)
  const colonMatch = /^(.*?):(\d+)(?::(\d+)|-(\d+))?$/.exec(raw);
  if (colonMatch?.[1] && !/^[a-zA-Z]$/.test(colonMatch[1])) {
    const line = Number(colonMatch[2]);
    const column = colonMatch[3] ? Number(colonMatch[3]) : undefined;
    const endLine = colonMatch[4] ? Number(colonMatch[4]) : undefined;

    return {
      path: colonMatch[1],
      line,
      ...(endLine !== undefined && endLine >= line ? { endLine } : {}),
      ...(column !== undefined ? { column } : {}),
    };
  }

  return { path: raw };
}

function hasPlausibleFileName(path: string): boolean {
  const cleaned = path.replaceAll('\\', '/').replace(/\/+$/, '');
  const base = cleaned.split('/').at(-1) ?? '';
  if (!base || base === '.' || base === '..') {
    return false;
  }

  const lowerBase = base.toLowerCase();
  if (KNOWN_FILENAMES.has(lowerBase) || lowerBase.startsWith('.env.')) {
    return true;
  }

  // Multi-segment absolute paths (e.g. /etc/hosts, C:\Windows\System32\drivers\etc\hosts)
  if (
    (cleaned.startsWith('/') || /^[a-zA-Z]:\//.test(cleaned)) &&
    cleaned.split('/').filter(Boolean).length >= 2
  ) {
    return true;
  }

  const dot = lowerBase.lastIndexOf('.');
  if (dot <= 0 || dot === lowerBase.length - 1) {
    return false;
  }

  const ext = lowerBase.slice(dot + 1);

  return KNOWN_EXTENSIONS.has(ext);
}

/**
 * Parses a raw token (from prose, inline code, or Markdown link href) into a
 * {@link WorkspaceFileReference} if it looks like a local file reference.
 */
export function parseFileReferenceToken(
  raw: string,
  options: { allowSpaces?: boolean } = {},
): WorkspaceFileReference | undefined {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('#') || (!options.allowSpaces && /\s/.test(trimmed))) {
    return undefined;
  }

  if (trimmed.startsWith('file://')) {
    try {
      const url = new URL(trimmed);
      if (url.protocol !== 'file:') {
        return undefined;
      }

      let fsPath = decodeURIComponent(url.pathname);
      if (/^\/[a-zA-Z]:\//.test(fsPath)) {
        fsPath = fsPath.slice(1);
      }

      const suffix = url.hash ? parseLineSuffix(`x${url.hash}`) : undefined;
      if (!hasPlausibleFileName(fsPath)) {
        return undefined;
      }

      return {
        path: fsPath,
        ...(suffix?.line !== undefined ? { line: suffix.line } : {}),
        ...(suffix?.endLine !== undefined ? { endLine: suffix.endLine } : {}),
        ...(suffix?.column !== undefined ? { column: suffix.column } : {}),
      };
    } catch {
      return undefined;
    }
  }

  // Reject external URLs (http:, https:, mailto:, javascript:, etc.) while allowing Windows C:\
  // and filename:line references like Program.cs:42 or README.md:15.
  if (
    EXTERNAL_SCHEME_RE.test(trimmed) &&
    !/^[a-zA-Z]:[\\/]/.test(trimmed) &&
    !/^[^:/\\]+:\d+(?::\d+|-\d+)?$/.test(trimmed)
  ) {
    return undefined;
  }

  const parsed = parseLineSuffix(trimmed);
  if (!hasPlausibleFileName(parsed.path)) {
    return undefined;
  }

  return {
    path: parsed.path,
    ...(parsed.line !== undefined ? { line: parsed.line } : {}),
    ...(parsed.endLine !== undefined ? { endLine: parsed.endLine } : {}),
    ...(parsed.column !== undefined ? { column: parsed.column } : {}),
  };
}

export function encodeWorkspaceFileFragment(ref: WorkspaceFileReference): string {
  return `${NEVO_FILE_FRAGMENT_PREFIX}${encodeURIComponent(JSON.stringify(ref))}`;
}

/**
 * Resolves a Markdown link `href` in `renderLink`:
 * - Returns `{ kind: 'external' }` for normal external URLs and `#` anchors.
 * - Returns `{ kind: 'blocked' }` for unsafe schemes (`javascript:`, `data:`, etc.).
 * - Returns `{ kind: 'file', reference }` for local workspace file references.
 */
export function classifyMarkdownHref(
  href: string | undefined,
):
  | { readonly kind: 'external' }
  | { readonly kind: 'blocked' }
  | { readonly kind: 'file'; readonly reference: WorkspaceFileReference } {
  if (!href) {
    return { kind: 'external' };
  }

  if (href.startsWith(NEVO_FILE_FRAGMENT_PREFIX)) {
    try {
      const parsed = JSON.parse(
        decodeURIComponent(href.slice(NEVO_FILE_FRAGMENT_PREFIX.length)),
      ) as WorkspaceFileReference;
      if (typeof parsed.path === 'string' && parsed.path.length > 0) {
        return { kind: 'file', reference: parsed };
      }
    } catch {
      return { kind: 'blocked' };
    }
  }

  if (href.startsWith('#')) {
    return { kind: 'external' };
  }

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*:)/.exec(href);
  if (schemeMatch && !/^[a-zA-Z]:[\\/]/.test(href) && !/^[^:/\\]+:\d+(?::\d+|-\d+)?$/.test(href)) {
    const scheme = schemeMatch[1]!.toLowerCase();
    if (scheme === 'file:') {
      const fileRef = parseFileReferenceToken(href);

      return fileRef ? { kind: 'file', reference: fileRef } : { kind: 'blocked' };
    }

    return ALLOWED_EXTERNAL_SCHEMES.has(scheme) ? { kind: 'external' } : { kind: 'blocked' };
  }

  const fileRef = parseFileReferenceToken(href, { allowSpaces: true });
  if (fileRef) {
    return { kind: 'file', reference: fileRef };
  }

  // Any remaining non-external, non-anchor href (e.g. an extensionless path like /etc/hosts or
  // docs/Makefile) must be treated as a workspace file reference rather than falling back to
  // browser navigation (which would reload the app).
  const parsed = parseLineSuffix(href.trim());
  if (!parsed.path) {
    return { kind: 'blocked' };
  }

  return {
    kind: 'file',
    reference: {
      path: parsed.path,
      ...(parsed.line !== undefined ? { line: parsed.line } : {}),
      ...(parsed.endLine !== undefined ? { endLine: parsed.endLine } : {}),
      ...(parsed.column !== undefined ? { column: parsed.column } : {}),
    },
  };
}

// Matches inline code (`...`) or existing markdown links ([...](...)) or bare file-like tokens.
const PROSE_TOKEN_RE =
  /(`[^`\r\n]+`|\[[^\]\r\n]*\]\([^)\r\n]+\)|https?:\/\/[^\s)<>]+|(?:[a-zA-Z]:[\\/]|\/|\.\.?[\\/])?[\w.@\\/-]+\.[a-zA-Z0-9]{1,10}(?::\d+(?::\d+|-\d+)?|#L\d+(?:-L?\d+|C\d+)?)?|(?:[a-zA-Z]:[\\/]|\/)[\w.@\\/-]+\/[\w.@\\/-]+(?::\d+(?::\d+|-\d+)?|#L\d+(?:-L?\d+|C\d+)?)?)/g;

function linkifyLineOutsideFences(line: string): string {
  return line.replace(PROSE_TOKEN_RE, (token, _g1, offset: number, full: string) => {
    // Preserve existing Markdown links and external URLs untouched
    if (token.startsWith('[') || token.startsWith('http://') || token.startsWith('https://')) {
      if (token.startsWith('[')) {
        const linkMatch = /^(\[[^\]\r\n]*\])\(([^)\r\n]+)\)$/.exec(token);
        if (linkMatch?.[2]!.startsWith('file://')) {
          const ref = parseFileReferenceToken(linkMatch[2]!);
          if (ref) {
            return `${linkMatch[1]}(${encodeWorkspaceFileFragment(ref)})`;
          }
        }
      }

      return token;
    }

    // Inline code: `src/Services/OrderService.cs:42` -> [`src/Services/OrderService.cs:42`](#nevo-workspace-file=...)
    if (token.startsWith('`') && token.endsWith('`')) {
      const inner = token.slice(1, -1);
      const ref = parseFileReferenceToken(inner);
      if (!ref) {
        return token;
      }

      return `[${token}](${encodeWorkspaceFileFragment(ref)})`;
    }

    // Avoid matching domain/version-like tokens preceded by `@` or inside words
    const prevChar = offset > 0 ? full[offset - 1] : '';
    if (prevChar && /[a-zA-Z0-9_/@]/.test(prevChar)) {
      return token;
    }

    const ref = parseFileReferenceToken(token);
    if (!ref) {
      return token;
    }

    return `[${token}](${encodeWorkspaceFileFragment(ref)})`;
  });
}

/**
 * Rewrites recognized workspace file references in agent Markdown (prose, inline code, and
 * `file://` Markdown links) into safe fragment links handled by `MarkdownDocument`'s `renderLink`,
 * without touching fenced code blocks or external URLs.
 */
export function linkifyWorkspaceFileReferences(markdown: string): string {
  const lines = markdown.split('\n');
  let activeFence: string | undefined;

  return lines
    .map((line) => {
      const trimmed = line.trimStart();
      const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
      if (fenceMatch) {
        const marker = fenceMatch[1]![0]!;
        if (!activeFence) {
          activeFence = marker;
        } else if (activeFence === marker && trimmed.replaceAll(marker, '').trim() === '') {
          activeFence = undefined;
        }

        return line;
      }

      if (activeFence) {
        return line;
      }

      return linkifyLineOutsideFences(line);
    })
    .join('\n');
}
