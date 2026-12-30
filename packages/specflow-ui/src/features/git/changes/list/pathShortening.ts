/**
 * The path is a repository inside the checkout ("vendor/calendar/"): Git lists it as one entry, the
 * only one that ends with a `/`.
 */
export const isNestedRepository = (path: string) => path.endsWith('/');

/** Where the name of a path starts: after its last `/`, but for the one a repository ends with. */
const nameStart = (path: string) => path.lastIndexOf('/', path.length - 2) + 1;

/** The file name of a repository path. */
export const nameOf = (path: string) =>
  path.slice(nameStart(path), isNestedRepository(path) ? -1 : undefined);

/** The folder of a repository path with its trailing `/` ("src/Identity.Api/"); '' at the root. */
export const folderOf = (path: string) => path.slice(0, nameStart(path));

/**
 * One rule for every folder shown on one line (a file header, a picker heading), never cutting a
 * word (changes-viewer.md, "The list of file diffs"): whole folders leave from the middle first
 * ("examples/…/NEvo.ExampleApp.Identity.Api/"), then the first one too
 * ("…/NEvo.ExampleApp.Identity.Api/"); a last folder that alone does not fit loses words from its
 * left at a ".", "-" or "_" ("…/…Identity.Api/"). `fits` measures a candidate.
 */
export function shortenFolder(folder: string, fits: (text: string) => boolean): string {
  if (!folder || fits(folder)) {
    return folder;
  }

  const segments = folder.replace(/\/$/, '').split('/');
  const tail = (keep: number) => segments.slice(segments.length - keep).join('/');
  for (let keep = segments.length - 2; keep >= 1; keep -= 1) {
    const candidate = `${segments[0]}/…/${tail(keep)}/`;
    if (fits(candidate)) {
      return candidate;
    }
  }

  for (let keep = segments.length - 1; keep >= 1; keep -= 1) {
    const candidate = `…/${tail(keep)}/`;
    if (fits(candidate)) {
      return candidate;
    }
  }

  const last = segments[segments.length - 1] ?? '';
  const prefix = segments.length > 1 ? '…/…' : '…';
  for (let index = 0; index < last.length; index += 1) {
    if ('.-_'.includes(last[index] ?? '') && index + 1 < last.length) {
      const candidate = `${prefix}${last.slice(index + 1)}/`;
      if (fits(candidate)) {
        return candidate;
      }
    }
  }

  return '…/';
}

/**
 * "Messaging…Configuration.cs": a file name shortened in its middle at word boundaries (camelCase,
 * ".", "-", "_"), its extension kept, never inside a word. The longest fitting
 * candidate wins.
 */
export function shortenName(name: string, fits: (text: string) => boolean): string {
  if (fits(name)) {
    return name;
  }

  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot) : '';
  const stem = name.slice(0, name.length - extension.length);
  const words = stem.match(/[A-Z]?[a-z0-9]+|[A-Z]+(?![a-z])|[._-]+[^._-]*/g) ?? [stem];
  let best: string | undefined;
  for (let head = 0; head <= words.length; head += 1) {
    for (let tail = 0; head + tail < words.length; tail += 1) {
      if (head === 0 && tail === 0) {
        continue;
      }

      const candidate = `${words.slice(0, head).join('')}…${words.slice(words.length - tail).join('')}${extension}`;
      if (fits(candidate) && candidate.length > (best?.length ?? 0)) {
        best = candidate;
      }
    }
  }

  return best ?? `…${extension}`;
}
