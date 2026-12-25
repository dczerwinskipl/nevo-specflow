import { constants } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

import { parse } from 'yaml';

import { assertNoLocalAuthorization, validateProjectAuthorizationSource } from '../features/auth';
import { parseDocsFeatureConfig } from '../features/docs';
import { parseSpecsFeatureConfig } from '../features/specs';
import { RuntimeConfigError } from './parsing/runtime-config-error';
import {
  assertLocalRuntimeConfigOwnership,
  assertProjectRuntimeConfigOwnership,
} from './ownership';
import { mergeRuntimeConfigValues } from './merge';
import { parseRuntimeConfig } from './parse';
import type { LoadedRuntimeConfig } from './types';
import { parseSessionsFeatureConfig } from '../features/sessions';
import { isRecord } from './parsing/value-parsers';

export interface LoadRuntimeConfigOptions {
  readonly projectConfigPath: string;
  readonly localConfigPath?: string;
}

export async function loadRuntimeConfig(
  options: LoadRuntimeConfigOptions,
): Promise<LoadedRuntimeConfig> {
  const { documents, sources } = await readConfigurationDocuments(options);
  const { project: projectDocument, local: localDocument } = documents;
  const projectPath = options.projectConfigPath;
  const localPath = options.localConfigPath;

  const projectSource = runtimeSection(projectDocument, projectPath, true);
  assertProjectRuntimeConfigOwnership(projectSource);
  validateProjectAuthorizationSource(projectSource);

  let localSource: Record<string, unknown> | undefined;
  if (sources.local !== undefined) {
    localSource = runtimeSection(localDocument, sources.local, false);
    if (localSource) {
      assertNoLocalAuthorization(localSource);
      assertLocalRuntimeConfigOwnership(localSource);
    }
  }

  const projectSpecs = isRecord(projectDocument) ? projectDocument.specs : undefined;
  const localSpecs = isRecord(localDocument) ? localDocument.specs : undefined;
  const specs = parseSpecsFeatureConfig(
    projectSpecs !== undefined && localSpecs !== undefined
      ? mergeRuntimeConfigValues(projectSpecs, localSpecs)
      : (localSpecs ?? projectSpecs),
  );

  const sessions = parseSessionsFeatureConfig({
    project: isRecord(projectDocument) ? projectDocument.sessions : undefined,
    local: isRecord(localDocument) ? localDocument.sessions : undefined,
  });
  const docs = parseDocsFeatureConfig({
    project: projectDocument,
    local: localDocument,
    projectPath,
    localPath,
  });
  const merged = localSource ? mergeRuntimeConfigValues(projectSource, localSource) : projectSource;

  return {
    config: { ...parseRuntimeConfig(merged), specs, sessions, docs },
    sources,
    documents,
  };
}

/** The parsed configuration files, before any validation; an absent local file is left out. */
export async function readConfigurationDocuments(
  options: LoadRuntimeConfigOptions,
): Promise<Pick<LoadedRuntimeConfig, 'documents' | 'sources'>> {
  const { projectConfigPath: project, localConfigPath: local } = options;
  assertAbsolutePath(project, 'projectConfigPath');
  if (local) {
    assertAbsolutePath(local, 'localConfigPath');
  }

  const projectDocument = await readRequiredConfig(project);
  if (!local || !(await fileExists(local))) {
    return { documents: { project: projectDocument }, sources: { project } };
  }

  return {
    documents: { project: projectDocument, local: await readRequiredConfig(local) },
    sources: { project, local },
  };
}

function assertAbsolutePath(path: string, name: string): void {
  if (!isAbsolute(path)) {
    throw new RuntimeConfigError(`${name} must be an absolute path supplied by the product shell.`);
  }
}

async function readRequiredConfig(path: string): Promise<unknown> {
  let source: string;
  try {
    source = await readFile(path, 'utf8');
  } catch (error) {
    if (isMissingFile(error)) {
      throw new RuntimeConfigError(`Required SpecFlow config file not found: ${path}`);
    }

    throw error;
  }

  try {
    return parse(source, { prettyErrors: false });
  } catch {
    throw new RuntimeConfigError(`Invalid YAML in ${path}.`);
  }
}

function runtimeSection(value: unknown, path: string, required: true): Record<string, unknown>;
function runtimeSection(
  value: unknown,
  path: string,
  required: false,
): Record<string, unknown> | undefined;
function runtimeSection(
  value: unknown,
  path: string,
  required: boolean,
): Record<string, unknown> | undefined {
  if (!isRecord(value)) {
    throw new RuntimeConfigError(`SpecFlow config root must be an object: ${path}`);
  }

  const runtime = value.runtime;
  if (runtime === undefined && !required) {
    return undefined;
  }

  // A project configuration without `runtime` is valid for the `docs` commands (for example one
  // with only a `docs` section), but the project is not initialized.
  if (runtime === undefined) {
    throw new RuntimeConfigError(
      `Nevo SpecFlow is not initialized: ${path} has no 'runtime' section. Run "nevo-specflow init"; it keeps the existing sections.`,
    );
  }

  if (!isRecord(runtime)) {
    throw new RuntimeConfigError(`SpecFlow config must define an object at 'runtime': ${path}`);
  }

  return runtime;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);

    return true;
  } catch (error) {
    if (isMissingFile(error)) {
      return false;
    }

    throw error;
  }
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}
