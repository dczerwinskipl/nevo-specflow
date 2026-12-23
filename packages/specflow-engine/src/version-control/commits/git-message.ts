/** Most characters of Git's own message a refusal, a record or a log carries. */
export const GIT_MESSAGE_MAX = 500;
const LINES_MAX = 3;
const PATH_MAX = 120;
/** Git's own lock file: a fixed name, so it may be shown although no commit names it. */
const INDEX_LOCK = '.git/index.lock';

/** Stands for a message of Git no known form covers. */
export const GIT_MESSAGE_HIDDEN =
  "(Git's message is not shown: it may contain a command or private data)";

/** The operating system's reasons Git ends a message with; repeated as they are written here. */
const REASONS = [
  'Filename too long',
  'File name too long',
  'Permission denied',
  'Operation not permitted',
  'No such file or directory',
  'No space left on device',
  'Disk quota exceeded',
  'Read-only file system',
  'File exists',
  'Is a directory',
  'Not a directory',
  'Directory not empty',
  'Input/output error',
  'Device or resource busy',
  'Resource temporarily unavailable',
  'Too many open files',
  'Too many levels of symbolic links',
  'Cannot allocate memory',
  'Invalid argument',
] as const;
const REASON = `(${REASONS.join('|')})`;

type PathOf = (path: string) => string;
type Form = readonly [
  form: RegExp,
  text: (path: PathOf, groups: readonly (string | undefined)[]) => string,
];

const form = (source: string): RegExp => new RegExp(`^${source}$`, 'u');
const because = (reason: string | undefined): string => (reason !== undefined ? `: ${reason}` : '');

/**
 * What may be repeated of Git's messages about a commit: each form is a whole line, and only a path
 * the commit names and an operating system reason of it are kept. The first that matches
 * holds; the forms that name a program come before the ones that end with a reason.
 */
const FORMS: readonly Form[] = [
  [
    form(
      `(?:external filter|cannot (?:run|exec|spawn|fork to run|feed the input to external filter)|initialization for subprocess|unexpected filter type).*`,
    ),
    () => 'a program configured in Git could not be run, or failed',
  ],
  [form(`could not open '(.*)' for reading(?:: ${REASON})?`), openForReading],
  [
    form(`(?:open|could not open|cannot open|unable to open)[ (]+["'](.*)["']\\)?(?:: ${REASON})?`),
    (path, [file, reason]) => `could not open ${path(file!)}${because(reason)}`,
  ],
  [form(`unable to index file '(.*)'`), (path, [file]) => `unable to index file ${path(file!)}`],
  [
    form(`(.*): (clean|smudge) filter '.*' failed`),
    (path, [file, kind]) => `${path(file!)}: ${kind!} filter failed`,
  ],
  [
    form(`[Uu]nable to create '(.*)'(?:: ${REASON}\\.?)?`),
    (path, [file, reason]) => `unable to create ${path(file!)}${because(reason)}`,
  ],
  [
    form(`(LF|CRLF) would be replaced by (LF|CRLF) in (.*)`),
    (path, [from, to, file]) => `${from!} would be replaced by ${to!} in ${path(file!)}`,
  ],
  [form(`invalid path '(.*)'`), (path, [file]) => `invalid path ${path(file!)}`],
  [
    form(`pathspec '(.*)' did not match any file.*`),
    (path, [file]) => `${path(file!)} did not match any file`,
  ],
  [form(`((?:updating|adding) files failed)`), (_path, [text]) => text!],
  [
    form(`insufficient permission for adding an object.*`),
    () => 'insufficient permission for adding an object to the repository database',
  ],
  [
    form(`(index file corrupt|failed to write commit object|unable to write new[_ ]index file)`),
    (_path, [text]) => text!,
  ],
  [form(`cannot lock ref.*`), () => 'cannot lock a ref'],
  [form(`gpg failed to sign the data.*`), () => 'gpg failed to sign the data'],
  [
    form(`(?:unable to auto-detect email|empty ident|no (?:email|name) was given).*`),
    () => 'the author name or e-mail address is not set in Git',
  ],
  [
    form(`detected dubious ownership in repository.*`),
    () => 'detected dubious ownership in the repository',
  ],
  [form(`not a git repository.*`), () => 'not a git repository'],
  [form(`.*: ${REASON}\\.?`), (_path, [reason]) => reason!],
];

function openForReading(path: PathOf, [file, reason]: readonly (string | undefined)[]): string {
  return `could not open ${path(file!)} for reading${because(reason)}`;
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * A path of a message as it may be shown: quoted, relative to the checkout `root`, its end when it is
 * long. Only one of `paths`, the files the command was given, is shown: any other text in its place
 * may be anything.
 */
function shownPath(root: string, paths: readonly string[]): PathOf {
  const given = new Set([...paths, INDEX_LOCK]);
  const folder = root.replace(/[\\/]+$/u, '');
  const checkout = new RegExp(
    `^${folder.split(/[\\/]/u).map(escaped).join('[\\\\/]+')}[\\\\/]+`,
    process.platform === 'win32' ? 'iu' : 'u',
  );

  return (path) => {
    const inside = (folder === '' ? path : path.replace(checkout, '')).replaceAll('\\', '/');
    if (!given.has(inside)) {
      return '(a path not shown)';
    }

    return `'${inside.length > PATH_MAX ? `…${inside.slice(1 - PATH_MAX)}` : inside}'`;
  };
}

/**
 * What Git itself said about a failed command, safe to show and to record: the `fatal:` and `error:`
 * lines of a known form ({@link FORMS}), at most three, and at most {@link GIT_MESSAGE_MAX}
 * characters. Git prints configured commands with their arguments, remotes, identities and paths, so
 * a line of any other form is never repeated: {@link GIT_MESSAGE_HIDDEN} when no line is known. In a
 * known form only fixed words and the `paths` the command was given (relative to `root`) are kept.
 * `undefined` when Git printed no such line.
 */
export function gitMessageOf(
  stderr: string,
  root: string,
  paths: readonly string[],
): string | undefined {
  const path = shownPath(root, paths);
  const lines = stderr
    .slice(0, 64 * 1024)
    .split(/\r?\n/u)
    .flatMap((line) => {
      const parts = /^(fatal|error): (.*)$/u.exec(line);

      return parts ? [{ level: parts[1]!, text: parts[2]! }] : [];
    });
  if (lines.length === 0) {
    return undefined;
  }

  const known = lines.flatMap(({ level, text }) => {
    for (const [known, shown] of FORMS) {
      const match = known.exec(text);
      if (match) {
        return [`${level}: ${shown(path, match.slice(1))}`];
      }
    }

    return [];
  });

  return known.length > 0
    ? [...new Set(known)].slice(0, LINES_MAX).join('\n').slice(0, GIT_MESSAGE_MAX)
    : GIT_MESSAGE_HIDDEN;
}
