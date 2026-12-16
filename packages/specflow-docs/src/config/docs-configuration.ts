// The one validation entry for the configuration this package owns: the checkout's `docs`
// namespace, optional local `docs.search.semantic`, and `ai.embeddings` / `ai.reranking`.
// In a linked worktree, CLI inherits the effective Project Home AI configuration
// (`homeProject` -> `homeLocal`) and allows conscious local overrides (`local`), while `docs.root`
// and project-level `docs.search.semantic` remain checkout-specific.
// It reads no files and no environment.

import {
  mergeRerankingLayers,
  parseRerankingLayer,
  type RerankingSettings,
} from '../search/reranking-settings';
import { DocsConfigError } from '../errors';
import {
  parseLocalDocsConfig,
  parseProjectDocsConfig,
  resolveSemanticEnabled,
  type DocsSemanticSource,
  type DocsSettings,
} from './docs-settings';
import {
  embeddingsSection,
  mergeEmbeddingsLayers,
  parseEmbeddingsLayer,
  type EmbeddingsSettings,
} from '../embeddings/embeddings-settings';
import type { ConfigRecord } from './values';

export type DocsEndpointSource = 'project-home' | 'worktree-override' | 'checkout' | 'none';

export interface DocsConfigSource {
  readonly semantic: DocsSemanticSource;
  readonly endpoint: DocsEndpointSource;
}

export interface DocsConfiguration {
  readonly docs: DocsSettings;
  /** `undefined`: no embedding endpoint is configured. */
  readonly embeddings: EmbeddingsSettings | undefined;
  readonly reranking?: RerankingSettings;
  /** Where the effective semantic opt-in and embedding endpoint came from (diagnostics). */
  readonly configSource?: DocsConfigSource;
}

/** The parsed top level of each configuration file; an absent file is `undefined`. */
export interface DocsConfigurationSources {
  readonly project: ConfigRecord | undefined;
  readonly local: ConfigRecord | undefined;
  /** How errors name the files, for example their paths. */
  readonly projectLabel: string;
  readonly localLabel: string;
  /**
   * When running in a linked worktree, Project Home's project and local configuration provide the
   * default effective AI infrastructure (`ai.embeddings`, `ai.reranking`) and workstation
   * `docs.search.semantic`. Absent in Project Home or standalone directories.
   */
  readonly homeProject?: ConfigRecord | undefined;
  readonly homeLocal?: ConfigRecord | undefined;
  readonly homeProjectLabel?: string;
  readonly homeLocalLabel?: string;
}

function inFile<T>(label: string, parse: () => T): T {
  try {
    return parse();
  } catch (err) {
    if (err instanceof DocsConfigError) {
      throw new DocsConfigError(`${label}: ${err.message}`, { cause: err });
    }

    throw err;
  }
}

/**
 * Validate `docs`, `ai.embeddings` and `ai.reranking` and resolve the effective settings. Other
 * namespaces are not read. Throws `DocsConfigError` naming the file and key of the first problem:
 * a project-owned `docs` key in a local file, an unknown or invalid key, a secret-like key or
 * value, or an incomplete endpoint.
 */
export function parseDocsConfiguration(sources: DocsConfigurationSources): DocsConfiguration {
  const { project, local, projectLabel, localLabel } = sources;
  const linkedWorktree =
    sources.homeProjectLabel !== undefined || sources.homeLocalLabel !== undefined;

  const parsedProjectDocs = inFile(projectLabel, () => parseProjectDocsConfig(project?.docs));

  if (linkedWorktree) {
    const homeProjectLabel = sources.homeProjectLabel ?? projectLabel;
    const homeLocalLabel = sources.homeLocalLabel ?? localLabel;

    const homeLocalDocs = inFile(homeLocalLabel, () =>
      parseLocalDocsConfig(sources.homeLocal?.docs),
    );
    const worktreeLocalDocs = inFile(localLabel, () => parseLocalDocsConfig(local?.docs));
    const resolvedSemantic = resolveSemanticEnabled(
      parsedProjectDocs.semanticDeclared,
      homeLocalDocs.semantic,
      worktreeLocalDocs.semantic,
    );
    const resolvedRoot =
      worktreeLocalDocs.root ?? homeLocalDocs.root ?? parsedProjectDocs.settings.root;

    const homeProjectEmbeddings = inFile(homeProjectLabel, () =>
      parseEmbeddingsLayer(embeddingsSection(sources.homeProject)),
    );
    const homeLocalEmbeddings = inFile(homeLocalLabel, () =>
      parseEmbeddingsLayer(embeddingsSection(sources.homeLocal)),
    );
    const worktreeLocalEmbeddings = inFile(localLabel, () =>
      parseEmbeddingsLayer(embeddingsSection(local)),
    );
    const embeddingsLabel = [
      homeProjectEmbeddings && homeProjectLabel,
      homeLocalEmbeddings && homeLocalLabel,
      worktreeLocalEmbeddings && localLabel,
    ]
      .filter(Boolean)
      .join(' + ');
    const embeddings = inFile(embeddingsLabel, () =>
      mergeEmbeddingsLayers(homeProjectEmbeddings, homeLocalEmbeddings, worktreeLocalEmbeddings),
    );

    const homeProjectReranking = inFile(homeProjectLabel, () =>
      parseRerankingLayer(sources.homeProject),
    );
    const homeLocalReranking = inFile(homeLocalLabel, () => parseRerankingLayer(sources.homeLocal));
    const worktreeLocalReranking = inFile(localLabel, () => parseRerankingLayer(local));
    const rerankingLabel = [
      homeProjectReranking && homeProjectLabel,
      homeLocalReranking && homeLocalLabel,
      worktreeLocalReranking && localLabel,
    ]
      .filter(Boolean)
      .join(' + ');
    const reranking = inFile(rerankingLabel, () =>
      mergeRerankingLayers(homeProjectReranking, homeLocalReranking, worktreeLocalReranking),
    );

    const endpointSource: DocsEndpointSource =
      embeddings === undefined
        ? 'none'
        : worktreeLocalEmbeddings !== undefined
          ? 'worktree-override'
          : 'project-home';

    return {
      docs: {
        root: resolvedRoot,
        search: { semantic: resolvedSemantic.enabled },
      },
      embeddings,
      ...(reranking === undefined ? {} : { reranking }),
      configSource: {
        semantic: resolvedSemantic.source,
        endpoint: endpointSource,
      },
    };
  }

  const localDocs = inFile(localLabel, () => parseLocalDocsConfig(local?.docs));
  const resolvedSemantic = resolveSemanticEnabled(
    parsedProjectDocs.semanticDeclared,
    localDocs.semantic,
  );
  const resolvedRoot = localDocs.root ?? parsedProjectDocs.settings.root;

  const projectEmbeddings = inFile(projectLabel, () =>
    parseEmbeddingsLayer(embeddingsSection(project)),
  );
  const localEmbeddings = inFile(localLabel, () => parseEmbeddingsLayer(embeddingsSection(local)));
  const mergedLabel = [projectEmbeddings && projectLabel, localEmbeddings && localLabel]
    .filter(Boolean)
    .join(' + ');
  const embeddings = inFile(mergedLabel, () =>
    mergeEmbeddingsLayers(projectEmbeddings, localEmbeddings),
  );

  const projectReranking = inFile(projectLabel, () => parseRerankingLayer(project));
  const localReranking = inFile(localLabel, () => parseRerankingLayer(local));
  const reranking = inFile(`${projectLabel} + ${localLabel}`, () =>
    mergeRerankingLayers(projectReranking, localReranking),
  );

  return {
    docs: {
      root: resolvedRoot,
      search: { semantic: resolvedSemantic.enabled },
    },
    embeddings,
    ...(reranking === undefined ? {} : { reranking }),
    configSource: {
      semantic: resolvedSemantic.source,
      endpoint: embeddings === undefined ? 'none' : 'checkout',
    },
  };
}
