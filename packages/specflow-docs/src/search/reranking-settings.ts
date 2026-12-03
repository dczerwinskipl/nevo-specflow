import { baseUrl, ENV_VAR_NAME, SECRET_KEY } from '../config/ai-endpoint';
import { onlyKeys, record, type ConfigRecord } from '../config/values';
import { DocsConfigError } from '../errors';

export interface RerankingSettings {
  /** Server selects the model; /rerank is appended. */
  readonly baseUrl: string;
  /** Required, calibrated for the served model and candidate text format. */
  readonly minScore: number;
  /** Minimum Unicode letters/digits in the query for vector-only hits; absent: no length gate. */
  readonly minQueryLength?: number;
  readonly apiKeyEnv?: string;
  /** At most 3000 ms, also clipped to the caller's remaining answer budget. */
  readonly timeoutMs?: number;
}

const KEYS = new Set(['baseUrl', 'minScore', 'minQueryLength', 'apiKeyEnv', 'timeoutMs']);

export function parseRerankingLayer(top: ConfigRecord | undefined): ConfigRecord | undefined {
  if (top?.ai === undefined) {
    return undefined;
  }

  const value = record(top.ai, 'ai').reranking;
  if (value === undefined) {
    return undefined;
  }

  const layer = record(value, 'ai.reranking');
  for (const key of Object.keys(layer)) {
    if (SECRET_KEY.test(key)) {
      throw new DocsConfigError(
        'ai.reranking: secrets belong in an environment variable named by apiKeyEnv.',
      );
    }
  }

  onlyKeys(layer, KEYS, 'ai.reranking');
  for (const [key, value] of Object.entries(layer)) {
    const path = `ai.reranking.${key}`;
    if (key === 'baseUrl') {
      baseUrl(value, path);
    } else if (key === 'minScore') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
        throw new DocsConfigError(`${path} must be a number between 0 and 1.`);
      }
    } else if (key === 'minQueryLength') {
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new DocsConfigError(`${path} must be a non-negative integer.`);
      }
    } else if (key === 'apiKeyEnv') {
      if (typeof value !== 'string' || !ENV_VAR_NAME.test(value)) {
        throw new DocsConfigError(`${path} must name an upper-case environment variable.`);
      }
    } else if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value <= 0 ||
      value > 3000
    ) {
      throw new DocsConfigError(`${path} must be an integer between 1 and 3000.`);
    }
  }

  return layer;
}

export function mergeRerankingLayers(
  project: ConfigRecord | undefined,
  local: ConfigRecord | undefined,
): RerankingSettings | undefined {
  if (project === undefined && local === undefined) {
    return undefined;
  }

  const merged = { ...project, ...local };
  for (const key of ['baseUrl', 'minScore']) {
    if (merged[key] === undefined) {
      throw new DocsConfigError(`ai.reranking.${key} is required when ai.reranking is configured.`);
    }
  }

  return merged as unknown as RerankingSettings;
}
