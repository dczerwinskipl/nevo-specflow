import type {
  ApiKeySetting,
  DocumentationSettings,
  SemanticSearchState,
} from '@nevo/specflow-contracts/settings';
import {
  DEFAULT_DOCS_SETTINGS,
  readProjectDocsFile,
  readProjectDocsSettings,
  SEARCH_DEFAULTS,
  type DocsConfiguration,
  type ProjectDocsSettings,
} from '@nevo/specflow-docs';

import type { ConfigurationDocuments, LoadedRuntimeConfig } from '../../../config/types';
import { isRecord } from '../../../config/parsing/value-parsers';
import { settingOf } from '../preview/setting';
import { previewOf, yamlPreview } from '../preview/yaml-preview';

const SHAPE = {
  docs: { root: 'text', search: { semantic: 'text' } },
  ai: {
    embeddings: {
      protocol: 'text',
      baseUrl: 'address',
      model: 'text',
      spaceId: 'text',
      dimensions: 'text',
      apiKeyEnv: 'text',
      queryInstruction: 'text',
      minSimilarity: 'text',
      batchSize: 'text',
      timeoutMs: 'text',
    },
    reranking: {
      baseUrl: 'address',
      minScore: 'text',
      minQueryLength: 'text',
      apiKeyEnv: 'text',
      timeoutMs: 'text',
    },
  },
} as const;

const DOCS_FILE_SHAPE = {
  taxonomy: { scopes: 'text', areas: 'text' },
  proposals: 'text',
  exclude: 'text',
} as const;

export type Environment = Readonly<Record<string, string | undefined>>;

export interface DocumentationSource {
  readonly loaded: LoadedRuntimeConfig;
  readonly projectRoot: string;
  readonly environment: Environment;
  /** Called with why the `docs` settings or `docs.yaml` cannot be used. */
  readonly failed: (error: unknown) => void;
}

/**
 * The `docs` settings and `docs.yaml` are read now, with the functions the documentation reader uses
 * for every request; `ai.embeddings` and `ai.reranking` are what the Runtime loaded at its start.
 */
export function documentationSettings(source: DocumentationSource): DocumentationSettings {
  const { loaded, projectRoot, environment } = source;
  const live = attempt(() => readProjectDocsSettings(projectRoot), source.failed);
  const docs = live?.docs;
  const documents = documentsInUse(loaded.documents, live);
  const embeddings = loaded.config.docs?.embeddings;
  const reranking = loaded.config.docs?.reranking;
  const setting = <T>(path: string, value: T | undefined, address = false) =>
    settingOf({ documents, path, value, address });
  const withDefault = <T>(path: string, value: T | undefined, defaultValue: T) =>
    settingOf({ documents, path, value, defaultValue });
  const apiKey = (
    path: string,
    variable: string | undefined,
    usable: (key: string | undefined) => boolean,
  ): ApiKeySetting => ({
    variable: setting(path, variable),
    ...(variable === undefined ? {} : { present: usable(environment[variable]) }),
  });

  return {
    semantic: {
      enabled: withDefault(
        'docs.search.semantic',
        docs?.search.semantic,
        DEFAULT_DOCS_SETTINGS.search.semantic,
      ),
      state: semanticState(docs, embeddings, reranking, environment),
    },
    embeddings: {
      protocol: withDefault<string>(
        'ai.embeddings.protocol',
        embeddings?.protocol ?? SEARCH_DEFAULTS.embeddings.protocol,
        SEARCH_DEFAULTS.embeddings.protocol,
      ),
      baseUrl: setting('ai.embeddings.baseUrl', embeddings?.baseUrl, true),
      model: setting('ai.embeddings.model', embeddings?.model),
      apiKey: apiKey('ai.embeddings.apiKeyEnv', embeddings?.apiKeyEnv, isEmbeddingKey),
      minSimilarity: setting('ai.embeddings.minSimilarity', embeddings?.minSimilarity),
      dimensions: setting('ai.embeddings.dimensions', embeddings?.dimensions),
      spaceId: setting('ai.embeddings.spaceId', embeddings?.spaceId),
      queryInstruction: setting('ai.embeddings.queryInstruction', embeddings?.queryInstruction),
      batchSize: withDefault<number>(
        'ai.embeddings.batchSize',
        embeddings?.batchSize ?? SEARCH_DEFAULTS.embeddings.batchSize,
        SEARCH_DEFAULTS.embeddings.batchSize,
      ),
      timeoutMs: withDefault<number>(
        'ai.embeddings.timeoutMs',
        embeddings?.timeoutMs ?? SEARCH_DEFAULTS.embeddings.timeoutMs,
        SEARCH_DEFAULTS.embeddings.timeoutMs,
      ),
    },
    reranking: {
      baseUrl: setting('ai.reranking.baseUrl', reranking?.baseUrl, true),
      minScore: setting('ai.reranking.minScore', reranking?.minScore),
      minQueryLength: withDefault<number>(
        'ai.reranking.minQueryLength',
        reranking?.minQueryLength ?? SEARCH_DEFAULTS.reranking.minQueryLength,
        SEARCH_DEFAULTS.reranking.minQueryLength,
      ),
      apiKey: apiKey('ai.reranking.apiKeyEnv', reranking?.apiKeyEnv, isRerankingKey),
      timeoutMs: withDefault<number>(
        'ai.reranking.timeoutMs',
        reranking?.timeoutMs ?? SEARCH_DEFAULTS.reranking.timeoutMs,
        SEARCH_DEFAULTS.reranking.timeoutMs,
      ),
    },
    // A local `docs.root` is for the `docs` commands only, so it is not the value in use here.
    root: settingOf({
      documents: { project: documents.project },
      path: 'docs.root',
      value: docs?.root,
      defaultValue: DEFAULT_DOCS_SETTINGS.root,
    }),
    content:
      docs === undefined
        ? { status: 'unavailable', reason: 'settings' }
        : (attempt(() => documentationContent(projectRoot, docs.root), source.failed) ?? {
            status: 'unavailable',
            reason: 'docs-file',
          }),
    yaml: yamlPreview(documents, SHAPE),
  };
}

function semanticState(
  docs: ProjectDocsSettings['docs'] | undefined,
  embeddings: DocsConfiguration['embeddings'],
  reranking: DocsConfiguration['reranking'],
  environment: Environment,
): SemanticSearchState {
  if (!docs?.search.semantic) {
    return 'off';
  }

  if (embeddings === undefined) {
    return 'no-endpoint';
  }

  if (embeddings.apiKeyEnv !== undefined && !isEmbeddingKey(environment[embeddings.apiKeyEnv])) {
    return 'missing-api-key';
  }

  return reranking?.apiKeyEnv !== undefined && !isRerankingKey(environment[reranking.apiKeyEnv])
    ? 'missing-reranking-api-key'
    : 'configured';
}

/** The files as the page shows them: `docs` as it is now, `ai` as it was loaded. */
function documentsInUse(
  loaded: ConfigurationDocuments,
  live: ProjectDocsSettings | undefined,
): ConfigurationDocuments {
  const sections = (document: unknown, docs: unknown) => ({
    docs,
    ai: isRecord(document) ? document.ai : undefined,
  });

  return {
    project: sections(loaded.project, live?.documents.project),
    local: sections(loaded.local, live?.documents.local),
  };
}

/** The embedding client refuses only an empty key; the reranker also one of spaces. */
const isEmbeddingKey = (key: string | undefined): boolean => key !== undefined && key !== '';
const isRerankingKey = (key: string | undefined): boolean => Boolean(key?.trim());

function attempt<T>(read: () => T, failed: (error: unknown) => void): T | undefined {
  try {
    return read();
  } catch (error) {
    failed(error);

    return undefined;
  }
}

function documentationContent(projectRoot: string, root: string): DocumentationSettings['content'] {
  const read = readProjectDocsFile(projectRoot, root);
  if (read === undefined) {
    return { status: 'unavailable', reason: 'folder' };
  }

  const { settings, file, document, present } = read;
  const inProject = (paths: readonly string[]) => paths.map((path) => `${root}/${path}`);
  const yaml = previewOf(document, DOCS_FILE_SHAPE);

  return {
    status: 'available',
    file,
    present,
    proposals: inProject(settings.proposals),
    exclude: inProject(settings.exclude),
    ...(settings.taxonomy.scopes ? { scopes: [...settings.taxonomy.scopes] } : {}),
    ...(settings.taxonomy.areas ? { areas: [...settings.taxonomy.areas] } : {}),
    ...(yaml === undefined ? {} : { yaml }),
  };
}
