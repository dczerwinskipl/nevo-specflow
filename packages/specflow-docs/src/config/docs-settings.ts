// The `docs` configuration namespace (ADR 0020, ADR 0022, architecture.runtime.configuration):
// `docs.root` is project-owned (`.nevo/config.yaml` only); `docs.search.semantic` may also be set
// in `.nevo/local/config.yaml` as a workstation preference, except that an explicit `false` in the
// checkout's project config acts as a prohibition that local configuration cannot override.
// What describes the documentation itself (taxonomy, path prefixes) is in `docs.yaml` next to it
// (`docs-file.ts`). This parser is file-free so Runtime config loading and the `docs` command
// share it.

import { DocsConfigError } from '../errors';
import { onlyKeys, record, relativeDirectory } from './values';

export interface DocsSettings {
  /** Documentation root relative to the project root, `/`-separated, without a trailing slash. */
  readonly root: string;
  readonly search: DocsSearchSettings;
}

export interface DocsSearchSettings {
  /** Opt-in to hybrid (semantic) `search`; it also needs an `ai.embeddings` endpoint. */
  readonly semantic: boolean;
}

/** The defaults when the `docs` namespace or one of its keys is absent (ADR 0020 defaults table). */
export const DEFAULT_DOCS_SETTINGS: DocsSettings = {
  root: 'docs',
  search: { semantic: false },
};

const DOCS_KEYS = new Set(['root', 'search']);
const LOCAL_DOCS_KEYS = new Set(['search']);
const SEARCH_KEYS = new Set(['semantic']);

export interface ParsedProjectDocsConfig {
  readonly settings: DocsSettings;
  /** Explicit `docs.search.semantic` value in the project file, or `undefined` when omitted. */
  readonly semanticDeclared: boolean | undefined;
}

/**
 * Parse the `docs` namespace of the project configuration, preserving whether
 * `docs.search.semantic` was explicitly declared (`true` / `false`) or omitted (`undefined`).
 */
export function parseProjectDocsConfig(value: unknown): ParsedProjectDocsConfig {
  if (value === undefined) {
    return { settings: DEFAULT_DOCS_SETTINGS, semanticDeclared: undefined };
  }

  const docs = record(value, 'docs');
  const root =
    docs.root === undefined
      ? DEFAULT_DOCS_SETTINGS.root
      : relativeDirectory(docs.root, 'docs.root');
  onlyKeys(docs, DOCS_KEYS, 'docs');

  let semanticDeclared: boolean | undefined;
  if (docs.search !== undefined) {
    const declared = record(docs.search, 'docs.search');
    onlyKeys(declared, SEARCH_KEYS, 'docs.search');
    if (declared.semantic !== undefined && typeof declared.semantic !== 'boolean') {
      throw new DocsConfigError('docs.search.semantic must be true or false.');
    }

    semanticDeclared = declared.semantic;
  }

  return {
    settings: { root, search: { semantic: semanticDeclared === true } },
    semanticDeclared,
  };
}

/** Parse the `docs` namespace of the project configuration; `undefined` means all defaults. */
export function parseDocsConfig(value: unknown): DocsSettings {
  return parseProjectDocsConfig(value).settings;
}

/**
 * Parse the optional `docs` namespace of a local configuration file (`.nevo/local/config.yaml`).
 * Only `docs.search.semantic` is permitted locally; any other `docs` key (such as `docs.root`) is
 * rejected as project-owned.
 */
export function parseLocalDocsSemantic(value: unknown): boolean | undefined {
  if (value === undefined) {
    return undefined;
  }

  const docs = record(value, 'docs');
  for (const key of Object.keys(docs)) {
    if (!LOCAL_DOCS_KEYS.has(key)) {
      throw new DocsConfigError(
        `documentation configuration is project-owned; only 'docs.search.semantic' can be set locally (found 'docs.${key}').`,
      );
    }
  }

  if (docs.search === undefined) {
    return undefined;
  }

  const declared = record(docs.search, 'docs.search');
  onlyKeys(declared, SEARCH_KEYS, 'docs.search');
  if (declared.semantic !== undefined && typeof declared.semantic !== 'boolean') {
    throw new DocsConfigError('docs.search.semantic must be true or false.');
  }

  return declared.semantic;
}

export type DocsSemanticSource = 'project' | 'home-local' | 'worktree-local' | 'default';

/**
 * Resolve effective `docs.search.semantic` across checkout project config, Project Home local
 * config, and optional worktree local config (CLI only).
 *
 * An explicit `false` in the checkout's project config is a prohibition that local configuration
 * cannot override.
 */
export function resolveSemanticEnabled(
  projectDeclared: boolean | undefined,
  homeLocal: boolean | undefined,
  worktreeLocal?: boolean,
): { readonly enabled: boolean; readonly source: DocsSemanticSource } {
  if (projectDeclared === false) {
    return { enabled: false, source: 'project' };
  }

  if (worktreeLocal !== undefined) {
    return { enabled: worktreeLocal, source: 'worktree-local' };
  }

  if (homeLocal !== undefined) {
    return { enabled: homeLocal, source: 'home-local' };
  }

  if (projectDeclared === true) {
    return { enabled: true, source: 'project' };
  }

  return { enabled: false, source: 'default' };
}
