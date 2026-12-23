/** Most characters of Git's own message a refusal, a record or a log carries. */
export const GIT_MESSAGE_MAX = 500;
const LINES_MAX = 3;

const CONTROL = /\p{Cc}/gu;
/** A drive, UNC or home path, or an absolute POSIX path; not the `/` inside a relative path. */
const ABSOLUTE_PATH = /(?<![\w./\\-])(?:[A-Za-z]:[\\/]|\\\\|~?\/)[^'":\n]*/gu;

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * What Git itself said about a failed command, safe to show and to record: only its own `fatal:` and
 * `error:` lines (never what a filter or another program printed beside them), at most three, with
 * the checkout's folder, every other absolute path, URLs and the command line of a configured filter
 * removed, no control characters, and at most {@link GIT_MESSAGE_MAX} characters. `undefined` when Git said nothing such.
 */
export function gitMessageOf(stderr: string, root: string): string | undefined {
  const folder = root.replace(/[\\/]+$/u, '');
  const checkout = new RegExp(
    folder.split(/[\\/]/u).map(escaped).join('[\\\\/]+') + '[\\\\/]+',
    process.platform === 'win32' ? 'giu' : 'gu',
  );
  const lines = stderr
    .slice(0, 64 * 1024)
    .split(/\r?\n/u)
    .filter((line) => /^(?:fatal|error): /u.test(line))
    .map((line) =>
      line
        .replace(CONTROL, ' ')
        .replace(folder === '' ? /$^/u : checkout, '')
        // The command line of a configured filter, which may hold anything.
        .replace(/external filter '.*'/gu, 'external filter')
        .replace(/\b([a-z][a-z0-9+.-]*:\/\/)\S*/giu, '$1…')
        .replace(ABSOLUTE_PATH, '(path outside the checkout)')
        .trim(),
    );
  const text = [...new Set(lines)].slice(0, LINES_MAX).join('\n');
  if (text === '') {
    return undefined;
  }

  return text.length > GIT_MESSAGE_MAX ? text.slice(0, GIT_MESSAGE_MAX - 1) + '…' : text;
}
