/** Settings opens these files only (`GET /api/settings/file`). */
export const isMarkdownPath = (path: string): boolean => /\.mdx?$/iu.test(path);

/**
 * Where a link in a shown Markdown file leads: to another Markdown file of the project, out of the
 * application, or nowhere (an anchor, a file of another type, a path out of the project).
 */
export type MarkdownTarget =
  { readonly kind: 'file'; readonly path: string } | { readonly kind: 'external' | 'none' };

const none: MarkdownTarget = { kind: 'none' };

/** `file`: the path of the file the link is in, relative to the project folder. */
export function markdownTarget(file: string, href: string | undefined): MarkdownTarget {
  const target = href?.trim() ?? '';
  if (/^(?:https?:|mailto:)/iu.test(target)) {
    return { kind: 'external' };
  }

  // Another scheme (a Windows drive too), another host, or a place in the same file.
  if (target === '' || /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/iu.test(target)) {
    return none;
  }

  const path = projectPath(file, target.replace(/[?#].*$/u, ''));

  return path !== undefined && isMarkdownPath(path) ? { kind: 'file', path } : none;
}

/** A path from the file's folder; one that starts with `/` is from the project folder. */
function projectPath(file: string, link: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(link);
  } catch {
    return undefined;
  }

  const parts = decoded.startsWith('/') ? [] : file.split('/').slice(0, -1);
  for (const part of decoded.split('/')) {
    if (part === '..') {
      if (parts.pop() === undefined) {
        return undefined;
      }
    } else if (part !== '' && part !== '.') {
      parts.push(part);
    }
  }

  return parts.join('/');
}
