/**
 * `git.worktrees.buildOutput`: names of ignored files and folders that a Close deletes with the
 * worktree without asking. A pattern is one path segment, matched case-sensitively, with `*` (any run
 * of characters) and `?` (one character).
 */
export const DEFAULT_BUILD_OUTPUT: readonly string[] = [
  'bin',
  'obj',
  'node_modules',
  'dist',
  'coverage',
  '.turbo',
  '.next',
  '.vs',
  'TestResults',
  '*.tsbuildinfo',
];

export const BUILD_OUTPUT_MAX_ENTRIES = 50;
const PATTERN_MAX_LENGTH = 100;

/** A pattern of wildcards and dots only would match files such as `.env`. */
export function isBuildOutputPattern(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= PATTERN_MAX_LENGTH &&
    value === value.trim() &&
    // eslint-disable-next-line no-control-regex -- control characters are never part of a file name.
    !/[/\\\u0000-\u001f]/u.test(value) &&
    /[^*?.]/u.test(value)
  );
}

/** The first of `patterns` that `name`, one path segment, matches; none when it is not build output. */
export function buildOutputMatcher(
  patterns: readonly string[],
): (name: string) => string | undefined {
  const matchers = patterns.map((pattern) => ({
    pattern,
    expression: new RegExp(
      '^' +
        pattern
          .replace(/[.+^${}()|[\]\\]/gu, '\\$&')
          .replaceAll('*', '.*')
          .replaceAll('?', '.') +
        '$',
      'su',
    ),
  }));

  return (name) => matchers.find(({ expression }) => expression.test(name))?.pattern;
}
