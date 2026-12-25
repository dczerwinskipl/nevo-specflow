// Reads the configuration files of the documentation capability: the project and local
// configuration (for the `docs` command; either may be absent and defaults apply; only `docs` and
// `ai.embeddings` / `ai.reranking` are read and validated, by the same `parseDocsConfiguration`
// Runtime config loading uses) and the optional `<docs.root>/docs.yaml` (whenever a corpus is
// opened).

import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parse } from 'yaml';

import { DocsConfigError, DocsLinkRejectedError } from '../errors';
import { parseDocsConfiguration, type DocsConfiguration } from './docs-configuration';
import { DOCS_FILE_NAME, parseDocsFile, type DocsFileSettings } from './docs-file';

/** Throw when any segment of `segments` below `base` exists and is a symbolic link or junction. */
export function rejectLink(base: string, segments: readonly string[]): void {
  let current = base;
  for (const segment of segments) {
    current = join(current, segment);
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new DocsLinkRejectedError(
        `${segments.join('/')} must not be a symbolic link or junction (${segment}).`,
      );
    }
  }
}

/** Matches Engine's `LocalConfigCopyState` without coupling `@nevo/specflow-docs` to the Engine. */
export type WorktreeLocalConfigState =
  'absent' | 'unchanged' | 'changed' | 'unrecorded' | 'unreadable';

export interface DocsConfigPaths {
  /** `.nevo/config.yaml` of the current checkout. */
  readonly projectConfigPath: string;
  /** `.nevo/local/config.yaml` of the current checkout. */
  readonly localConfigPath: string;
  /** Current checkout root, used for full-path symlink/junction checks when present. */
  readonly root?: string;
  /** Project Home root when running in a linked worktree, used for full-path symlink checks. */
  readonly homeRoot?: string;
  /**
   * When running in a linked worktree, Project Home's `.nevo/config.yaml` and
   * `.nevo/local/config.yaml` provide the default effective AI infrastructure and workstation
   * `docs.search.semantic`.
   */
  readonly homeProjectConfigPath?: string;
  readonly homeLocalConfigPath?: string;
  /**
   * Copy state of a linked worktree's `.nevo/local/config.yaml` relative to Engine's Create copy.
   * `'unchanged'` is ignored as a historical copy so Project Home settings propagate; `'changed'`
   * and `'unrecorded'` act as explicit CLI overrides; `'unreadable'` fails configuration loading.
   */
  readonly localConfigState?: WorktreeLocalConfigState;
}

export function readTopLevel(
  path: string,
  options: { readonly rejectSymlink?: boolean } = {},
): Record<string, unknown> | undefined {
  if (!existsSync(path)) {
    return undefined;
  }

  if (options.rejectSymlink) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat !== undefined && (!stat.isFile() || stat.isSymbolicLink())) {
      throw new DocsConfigError(`${path} must be a regular file, not a symbolic link or junction.`);
    }
  }

  let parsed: unknown;
  try {
    parsed = parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new DocsConfigError(
      `Cannot read ${path}: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }

  if (parsed === null || parsed === undefined) {
    return undefined;
  }

  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new DocsConfigError(`${path} must contain a YAML mapping.`);
  }

  return parsed as Record<string, unknown>;
}

/** Read the applicable configuration files and validate the namespaces this package owns. */
export function loadDocsSettings(paths: DocsConfigPaths): DocsConfiguration {
  const linkedWorktree =
    paths.homeProjectConfigPath !== undefined || paths.homeLocalConfigPath !== undefined;

  if (linkedWorktree) {
    if (paths.localConfigState === 'unreadable') {
      throw new DocsConfigError(
        `${paths.localConfigPath}: local configuration or its copy record cannot be read; inspect or remove it before continuing.`,
      );
    }

    const useWorktreeLocal =
      paths.localConfigState === 'changed' ||
      paths.localConfigState === 'unrecorded' ||
      paths.localConfigState === undefined;

    if (paths.homeRoot !== undefined) {
      rejectLink(paths.homeRoot, ['.nevo', 'config.yaml']);
      rejectLink(paths.homeRoot, ['.nevo', 'local', 'config.yaml']);
    }

    if (useWorktreeLocal && paths.root !== undefined) {
      rejectLink(paths.root, ['.nevo', 'local', 'config.yaml']);
    }

    return parseDocsConfiguration({
      project: readTopLevel(paths.projectConfigPath),
      local: useWorktreeLocal
        ? readTopLevel(paths.localConfigPath, { rejectSymlink: true })
        : undefined,
      projectLabel: paths.projectConfigPath,
      localLabel: paths.localConfigPath,
      homeProject:
        paths.homeProjectConfigPath === undefined
          ? undefined
          : readTopLevel(paths.homeProjectConfigPath, { rejectSymlink: true }),
      homeLocal:
        paths.homeLocalConfigPath === undefined
          ? undefined
          : readTopLevel(paths.homeLocalConfigPath, { rejectSymlink: true }),
      ...(paths.homeProjectConfigPath === undefined
        ? {}
        : { homeProjectLabel: paths.homeProjectConfigPath }),
      ...(paths.homeLocalConfigPath === undefined
        ? {}
        : { homeLocalLabel: paths.homeLocalConfigPath }),
    });
  }

  return parseDocsConfiguration({
    project: readTopLevel(paths.projectConfigPath),
    local: readTopLevel(paths.localConfigPath),
    projectLabel: paths.projectConfigPath,
    localLabel: paths.localConfigPath,
  });
}

/**
 * Read and validate `<docs.root>/docs.yaml`; an absent or empty file means the defaults. Throws
 * `DocsConfigError` naming the file and the key of the first problem.
 */
export function loadDocsFile(projectRoot: string, root: string): DocsFileSettings {
  return loadDocsFileWithSource(projectRoot, root).settings;
}

export interface DocsFileWithSource {
  readonly settings: DocsFileSettings;
  /** Relative to the project root, `/`-separated. */
  readonly file: string;
  /** The parsed file; `undefined` when it is absent or empty. */
  readonly document: Record<string, unknown> | undefined;
  readonly present: boolean;
}

/** {@link loadDocsFile} together with the parsed file, for a reader that shows where values are set. */
export function loadDocsFileWithSource(projectRoot: string, root: string): DocsFileWithSource {
  const path = join(projectRoot, ...root.split('/'), DOCS_FILE_NAME);
  const document = readTopLevel(path);
  try {
    return {
      settings: parseDocsFile(document),
      file: `${root}/${DOCS_FILE_NAME}`,
      document,
      present: existsSync(path),
    };
  } catch (err) {
    if (err instanceof DocsConfigError) {
      throw new DocsConfigError(`${path}: ${err.message}`, { cause: err });
    }

    throw err;
  }
}
