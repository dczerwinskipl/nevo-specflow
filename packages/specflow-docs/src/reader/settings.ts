// The documentation settings of one checkout, as a reader needs them: only the `docs` namespace of
// `<checkout>/.nevo/config.yaml` plus `<docs.root>/docs.yaml`, combined with Project Home's local
// `docs.search.semantic` preference when provided. Other namespaces are not read, so an `ai:`
// block of a worktree can neither fail the read nor reach an embedding endpoint (ADR 0022).

import { statSync } from 'node:fs';
import { join } from 'node:path';

import { DocsConfigError } from '../errors';
import { DOCS_FILE_NAME, type CorpusSettings, type DocsFileSettings } from '../config/docs-file';
import {
  parseLocalDocsSemantic,
  parseProjectDocsConfig,
  resolveSemanticEnabled,
  type DocsSettings,
} from '../config/docs-settings';
import {
  loadDocsFile,
  loadDocsFileWithSource,
  readTopLevel,
  rejectLink,
  type DocsFileWithSource,
} from '../config/load-docs-settings';
import { corpusSettingsFingerprint } from '../config/settings-fingerprint';

export type CheckoutDocsSettings =
  | {
      /** The resolved `docs.root` (default `docs`) is not an existing directory. */
      readonly status: 'not-configured';
      /** That `docs.root`, relative to the checkout. */
      readonly root: string;
    }
  | {
      readonly status: 'configured';
      readonly docs: DocsSettings;
      readonly file: DocsFileSettings;
      /** What `openCorpus` works with; pass it on so `docs.yaml` is not read again. */
      readonly corpus: CorpusSettings;
      /** Changes whenever `docs` or `docs.yaml` change in a way that affects a reader. */
      readonly fingerprint: string;
    };

export interface ReadCheckoutDocsSettingsOptions {
  /** Refuse a symbolic link or junction at `docs.root`, `.nevo/config.yaml` or `docs.yaml`. */
  readonly rejectLinks: boolean;
  /**
   * Optional workstation-local `docs.search.semantic` read from Project Home's
   * `.nevo/local/config.yaml`. Overrides the checkout's project config, like every overridable key
   * (Local > Project > Product default, docs/architecture/runtime/configuration.md).
   */
  readonly homeLocalSemantic?: boolean | undefined;
}

const CONFIG_PATH = ['.nevo', 'config.yaml'];
const LOCAL_CONFIG_PATH = ['.nevo', 'local', 'config.yaml'];

/**
 * Read Project Home's workstation-local `docs.search.semantic` preference from
 * `<homeRoot>/.nevo/local/config.yaml`. Ignores all other namespaces; throws `DocsConfigError` for
 * invalid `docs` keys and `DocsLinkRejectedError` for a refused symlink or junction.
 */
export function readHomeLocalDocsSemantic(
  homeRoot: string,
  { rejectLinks }: { readonly rejectLinks: boolean },
): boolean | undefined {
  if (rejectLinks) {
    rejectLink(homeRoot, LOCAL_CONFIG_PATH);
  }

  try {
    return parseLocalDocsSemantic(readTopLevel(join(homeRoot, ...LOCAL_CONFIG_PATH))?.docs);
  } catch (err) {
    if (err instanceof DocsConfigError) {
      throw new DocsConfigError(`${LOCAL_CONFIG_PATH.join('/')}: ${err.message}`, { cause: err });
    }

    throw err;
  }
}

/** The `docs` namespace a reader of `checkoutRoot` applies, without `docs.yaml`. */
function readCheckoutDocsNamespace(
  checkoutRoot: string,
  { rejectLinks, homeLocalSemantic }: ReadCheckoutDocsSettingsOptions,
): DocsSettings {
  if (rejectLinks) {
    rejectLink(checkoutRoot, CONFIG_PATH);
  }

  try {
    const parsed = parseProjectDocsConfig(readTopLevel(join(checkoutRoot, ...CONFIG_PATH))?.docs);
    const resolved = resolveSemanticEnabled(parsed.semanticDeclared, homeLocalSemantic);

    return { root: parsed.settings.root, search: { semantic: resolved.enabled } };
  } catch (err) {
    if (err instanceof DocsConfigError) {
      throw new DocsConfigError(`${CONFIG_PATH.join('/')}: ${err.message}`, { cause: err });
    }

    throw err;
  }
}

function rejectDocsFileLinks(checkoutRoot: string, root: string): void {
  rejectLink(checkoutRoot, root.split('/'));
  rejectLink(checkoutRoot, [...root.split('/'), DOCS_FILE_NAME]);
}

/** The `docs` settings in use for the Project Home, with what each configuration file sets. */
export interface ProjectDocsSettings {
  readonly docs: DocsSettings;
  /** The `docs` value of each file. A local `docs.root` is for the `docs` commands only. */
  readonly documents: { readonly project?: unknown; readonly local?: unknown };
}

/** What a running Runtime applies to the Project Home now; throws like {@link readCheckoutDocsSettings}. */
export function readProjectDocsSettings(homeRoot: string): ProjectDocsSettings {
  const homeLocalSemantic = readHomeLocalDocsSemantic(homeRoot, { rejectLinks: true });

  return {
    docs: readCheckoutDocsNamespace(homeRoot, { rejectLinks: true, homeLocalSemantic }),
    documents: {
      project: readTopLevel(join(homeRoot, ...CONFIG_PATH))?.docs,
      local: readTopLevel(join(homeRoot, ...LOCAL_CONFIG_PATH))?.docs,
    },
  };
}

/** Like the CLI, the defaults apply; a root that is not a directory means no documentation. */
function isDocsRoot(checkoutRoot: string, root: string): boolean {
  const path = join(checkoutRoot, ...root.split('/'));

  return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

/**
 * `<root>/docs.yaml` of the Project Home as a running Runtime reads it, with the parsed file;
 * `undefined` when `root` is not an existing directory (`not-configured` for a reader).
 */
export function readProjectDocsFile(
  homeRoot: string,
  root: string,
): DocsFileWithSource | undefined {
  rejectDocsFileLinks(homeRoot, root);

  return isDocsRoot(homeRoot, root) ? loadDocsFileWithSource(homeRoot, root) : undefined;
}

/**
 * Read the documentation settings of `checkoutRoot`. Throws `DocsConfigError` when the `docs`
 * namespace or `docs.yaml` is invalid and `DocsLinkRejectedError` for a refused link.
 */
export function readCheckoutDocsSettings(
  checkoutRoot: string,
  options: ReadCheckoutDocsSettingsOptions,
): CheckoutDocsSettings {
  const docs = readCheckoutDocsNamespace(checkoutRoot, options);
  if (options.rejectLinks) {
    rejectDocsFileLinks(checkoutRoot, docs.root);
  }

  if (!isDocsRoot(checkoutRoot, docs.root)) {
    return { status: 'not-configured', root: docs.root };
  }

  const file = loadDocsFile(checkoutRoot, docs.root);
  const corpus: CorpusSettings = { root: docs.root, ...file };

  return {
    status: 'configured',
    docs,
    file,
    corpus,
    fingerprint: corpusSettingsFingerprint(corpus, docs.search.semantic),
  };
}
