import { isDocumentAuthoringRecord } from '../../../document-authoring';
import { isRecordedDocumentOrigin, originEntry } from '../../../document-origin';
import { CATALOGUE_ID_PATTERN, DOCUMENT_ID_PATTERN } from '@nevo/specflow-contracts/documents';

import { sha256Hex } from '../../../../hash';
import { exactKeys, isRecord } from '../../../durable/guards';
import { validateDocumentPath, validateFolderPath } from '../../../document-rules';
import { isExplicitSpecificationSlug } from '../../../model';
import { isExecutionStatePath } from '../../../execution-paths';
import { documentChangeError } from '../errors';
import { containerDirectory, isReservedContainerPath, isTaskContainerId } from './container';
import { DOCUMENT_BATCH_MAX_PATHS, DOCUMENT_PLAN_MAX_BYTES } from '../limits';
import {
  DOCUMENT_CHANGE_ACTIONS,
  DOCUMENT_CHANGE_PLAN_VERSION,
  PLANNED_PATH_ROLES,
  containerOfPlan,
  manifestPathOf,
  type DocumentChangeAction,
  type DocumentChangePlan,
  type FileState,
  type PathSource,
  type PlannedDocument,
  type PlannedPath,
  type PlannedRegistry,
  type PlannedTemplate,
} from './model';

const SHA256 = /^[0-9a-f]{64}$/u;
const SPEC_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const DOCUMENT_ID = new RegExp(DOCUMENT_ID_PATTERN, 'u');
const DERIVED_ID = /^u-[0-9a-f]{32}$/u;
const CATALOGUE_ID = new RegExp(CATALOGUE_ID_PATTERN, 'u');
/** The words of a `workflow` plan: one line of printable text (it becomes a commit subject). */
export const WORKFLOW_SUMMARY_MAX_CHARACTERS = 100;
const SUMMARY_FORBIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

function isSummary(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim() === value &&
    value.length > 0 &&
    Array.from(value).length <= WORKFLOW_SUMMARY_MAX_CHARACTERS &&
    !SUMMARY_FORBIDDEN.test(value)
  );
}

/** The evidence a journal keeps of a plan file: its hash (the payload key) and its size. */
export interface PlanEvidence {
  readonly sha256: string;
  readonly bytes: number;
}

export interface EncodedPlan extends PlanEvidence {
  /** Canonical JSON; also the content to store under `sha256` in the payload store. */
  readonly text: string;
}

/**
 * Canonical encoding of a plan (fixed key order, no whitespace). The text is validated by the
 * decoder before it is returned, so a writer can never store a plan the reader would refuse.
 */
export function encodePlan(plan: DocumentChangePlan): EncodedPlan {
  const text = JSON.stringify(canonicalPlan(plan));
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > DOCUMENT_PLAN_MAX_BYTES) {
    throw documentChangeError('plan-invalid', 'Plan too large.');
  }

  decodePlan(text);

  return { text, sha256: sha256Hex(text), bytes };
}

/** Strict decode of a plan file's text. Any violation is `plan-invalid`. */
export function decodePlan(text: string): DocumentChangePlan {
  if (Buffer.byteLength(text, 'utf8') > DOCUMENT_PLAN_MAX_BYTES) {
    throw invalid();
  }

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid();
  }

  return validatePlan(value);
}

/** Decodes a stored plan and proves it is the one the evidence names. */
export function decodePlanWithEvidence(text: string, evidence: PlanEvidence): DocumentChangePlan {
  if (Buffer.byteLength(text, 'utf8') !== evidence.bytes || sha256Hex(text) !== evidence.sha256) {
    throw invalid();
  }

  return decodePlan(text);
}

function invalid(): Error {
  return documentChangeError('plan-invalid', 'The document change plan is unreadable.');
}

function canonicalPlan(plan: DocumentChangePlan): Record<string, unknown> {
  return {
    version: plan.version,
    action: plan.action,
    specId: plan.specId,
    slug: plan.slug,
    ...(plan.taskId !== undefined ? { taskId: plan.taskId } : {}),
    directory: plan.directory,
    paths: plan.paths.map((path) => ({
      path: path.path,
      role: path.role,
      pre: canonicalState(path.pre),
      post: canonicalState(path.post),
      source: canonicalSource(path.source),
    })),
    documents: plan.documents.map((document) => ({
      id: document.id,
      path: document.path,
      ...(document.type !== undefined ? { type: document.type } : {}),
      sha256: document.sha256,
      bytes: document.bytes,
    })),
    removedDocumentIds: [...plan.removedDocumentIds],
    folders: [...plan.folders],
    allocatedIds: [...plan.allocatedIds],
    templates: plan.templates.map((template) => ({
      path: template.path,
      templateId: template.templateId,
      sha256: template.sha256,
    })),
    ...(plan.registry !== undefined
      ? {
          registry: {
            documents: plan.registry.documents.map((entry) => ({
              ...(entry.authoring !== undefined
                ? {
                    authoring: {
                      state: entry.authoring.state,
                      generation: entry.authoring.generation,
                    },
                  }
                : {}),
              id: entry.id,
              path: entry.path,
              type: entry.type,
              ...(entry.baselineRevision !== undefined
                ? { baselineRevision: entry.baselineRevision }
                : {}),
              ...originEntry(entry),
            })),
            folders: [...plan.registry.folders],
          },
        }
      : {}),
    ...(plan.removedFolder !== undefined ? { removedFolder: plan.removedFolder } : {}),
    ...(plan.summary !== undefined ? { summary: plan.summary } : {}),
  };
}

function canonicalState(state: FileState): unknown {
  return state === null ? null : { sha256: state.sha256, bytes: state.bytes };
}

function canonicalSource(source: PathSource): unknown {
  return source.kind === 'moved-from'
    ? { kind: source.kind, path: source.path }
    : { kind: source.kind };
}

const PLAN_KEYS = [
  'version',
  'action',
  'specId',
  'slug',
  'taskId',
  'directory',
  'paths',
  'documents',
  'removedDocumentIds',
  'folders',
  'allocatedIds',
  'templates',
  'registry',
  'removedFolder',
  'summary',
] as const;

function validatePlan(value: unknown): DocumentChangePlan {
  if (
    !isRecord(value) ||
    !exactKeys(value, PLAN_KEYS, ['taskId', 'registry', 'removedFolder', 'summary'])
  ) {
    throw invalid();
  }

  if (value.action === 'workflow') {
    return validateWorkflowPlan(value);
  }

  if (value.summary !== undefined) {
    throw invalid();
  }

  if (
    value.version !== DOCUMENT_CHANGE_PLAN_VERSION ||
    !isAction(value.action) ||
    typeof value.specId !== 'string' ||
    !SPEC_ID.test(value.specId) ||
    !isExplicitSpecificationSlug(value.slug) ||
    (value.taskId !== undefined &&
      (typeof value.taskId !== 'string' || !isTaskContainerId(value.taskId)))
  ) {
    throw invalid();
  }

  const taskId = value.taskId;
  const container = containerOfPlan(taskId === undefined ? {} : { taskId });
  if (value.directory !== containerDirectory(value.slug, container)) {
    throw invalid();
  }

  const directory = value.directory;
  const paths = validatePaths(value.paths, directory, taskId);
  const documents = validateDocuments(value.documents);
  const removed = validateIds(value.removedDocumentIds);
  const allocated = validateIds(value.allocatedIds);
  const folders = validateFolders(value.folders);
  const templates = validateTemplates(value.templates);
  const registry = value.registry === undefined ? undefined : validateRegistry(value.registry);
  const removedFolder =
    value.removedFolder === undefined ? undefined : validateFolders([value.removedFolder])[0];
  const hasManifest = paths.some((path) => path.role === 'manifest');
  if (hasManifest !== (registry !== undefined)) {
    throw invalid();
  }

  const plan: DocumentChangePlan = {
    version: DOCUMENT_CHANGE_PLAN_VERSION,
    action: value.action,
    specId: value.specId,
    slug: value.slug,
    ...(taskId !== undefined ? { taskId } : {}),
    directory,
    paths,
    documents,
    removedDocumentIds: removed,
    folders,
    allocatedIds: allocated,
    templates,
    ...(registry !== undefined ? { registry } : {}),
    ...(removedFolder !== undefined ? { removedFolder } : {}),
  };
  // The canonical form is the only accepted form: a hand-edited plan that reorders keys is refused.
  if (JSON.stringify(canonicalPlan(plan)) !== JSON.stringify(value)) {
    throw invalid();
  }

  return plan;
}

/**
 * A `workflow` plan: the commit of paths the Specification execution store wrote. It belongs to the
 * Specification (no Task, no registry, no documents), every path is execution state of it
 * (`.execution/**`, `tasks/**`) and was `written` (or removed), and it carries its `summary`.
 */
function validateWorkflowPlan(value: Record<string, unknown>): DocumentChangePlan {
  if (
    value.version !== DOCUMENT_CHANGE_PLAN_VERSION ||
    typeof value.specId !== 'string' ||
    !SPEC_ID.test(value.specId) ||
    !isExplicitSpecificationSlug(value.slug) ||
    value.taskId !== undefined ||
    value.registry !== undefined ||
    value.removedFolder !== undefined ||
    !isSummary(value.summary) ||
    value.directory !== containerDirectory(value.slug, containerOfPlan({}))
  ) {
    throw invalid();
  }

  const directory = value.directory;
  if (!Array.isArray(value.paths) || value.paths.length === 0) {
    throw invalid();
  }

  const seen = new Set<string>();
  const paths = (value.paths as unknown[]).map((entry): PlannedPath => {
    if (
      !isRecord(entry) ||
      !exactKeys(entry, ['path', 'role', 'pre', 'post', 'source']) ||
      typeof entry.path !== 'string' ||
      entry.role !== 'document' ||
      !entry.path.startsWith(directory + '/') ||
      !isExecutionStatePath(entry.path.slice(directory.length + 1)) ||
      seen.has(entry.path) ||
      !isRecord(entry.source)
    ) {
      throw invalid();
    }

    seen.add(entry.path);
    const pre = validateState(entry.pre);
    const post = validateState(entry.post);
    const kind = post === null ? 'none' : 'written';
    if (!exactKeys(entry.source, ['kind']) || entry.source.kind !== kind) {
      throw invalid();
    }

    return { path: entry.path, role: 'document', pre, post, source: { kind } };
  });
  for (const list of [
    value.documents,
    value.removedDocumentIds,
    value.folders,
    value.allocatedIds,
    value.templates,
  ]) {
    if (!Array.isArray(list) || list.length > 0) {
      throw invalid();
    }
  }

  const plan: DocumentChangePlan = {
    version: DOCUMENT_CHANGE_PLAN_VERSION,
    action: 'workflow',
    specId: value.specId,
    slug: value.slug,
    directory,
    paths,
    documents: [],
    removedDocumentIds: [],
    folders: [],
    allocatedIds: [],
    templates: [],
    summary: value.summary,
  };
  if (JSON.stringify(canonicalPlan(plan)) !== JSON.stringify(value)) {
    throw invalid();
  }

  return plan;
}

function isAction(value: unknown): value is DocumentChangeAction {
  return (
    typeof value === 'string' && (DOCUMENT_CHANGE_ACTIONS as readonly string[]).includes(value)
  );
}

function validatePaths(
  value: unknown,
  directory: string,
  taskId: string | undefined,
): PlannedPath[] {
  if (!Array.isArray(value) || value.length > DOCUMENT_BATCH_MAX_PATHS) {
    throw invalid();
  }

  const seen = new Set<string>();
  const container = containerOfPlan(taskId === undefined ? {} : { taskId });
  const manifest = manifestPathOf({ directory, ...(taskId === undefined ? {} : { taskId }) });
  const result = (value as unknown[]).map((entry, index): PlannedPath => {
    if (!isRecord(entry) || !exactKeys(entry, ['path', 'role', 'pre', 'post', 'source'])) {
      throw invalid();
    }

    const role = entry.role;
    if (
      typeof entry.path !== 'string' ||
      typeof role !== 'string' ||
      !(PLANNED_PATH_ROLES as readonly string[]).includes(role)
    ) {
      throw invalid();
    }

    if (role === 'manifest') {
      if (entry.path !== manifest || index !== value.length - 1) {
        throw invalid();
      }
    } else if (
      !entry.path.startsWith(directory + '/') ||
      !validateDocumentPath(entry.path.slice(directory.length + 1)).ok ||
      isReservedContainerPath(container, entry.path.slice(directory.length + 1))
    ) {
      throw invalid();
    }

    if (seen.has(entry.path)) {
      throw invalid();
    }

    seen.add(entry.path);
    const pre = validateState(entry.pre);
    const post = validateState(entry.post);
    const source = validateSource(entry.source, post, directory);

    return { path: entry.path, role: role as PlannedPath['role'], pre, post, source };
  });
  for (const path of result) {
    if (path.source.kind !== 'moved-from') {
      continue;
    }

    const originPath = path.source.path;
    const origin = result.find((candidate) => candidate.path === originPath);
    // The origin is removed by the same plan and holds exactly the bytes that move.
    if (
      origin?.post !== null ||
      origin.pre === null ||
      path.post === null ||
      !sameState(origin.pre, path.post)
    ) {
      throw invalid();
    }
  }

  return result;
}

function sameState(left: NonNullable<FileState>, right: NonNullable<FileState>): boolean {
  return left.sha256 === right.sha256 && left.bytes === right.bytes;
}

function validateState(value: unknown): FileState {
  if (value === null) {
    return null;
  }

  if (
    !isRecord(value) ||
    !exactKeys(value, ['sha256', 'bytes']) ||
    typeof value.sha256 !== 'string' ||
    !SHA256.test(value.sha256) ||
    typeof value.bytes !== 'number' ||
    !Number.isInteger(value.bytes) ||
    value.bytes < 0
  ) {
    throw invalid();
  }

  return { sha256: value.sha256, bytes: value.bytes };
}

function validateSource(value: unknown, post: FileState, directory: string): PathSource {
  if (!isRecord(value) || typeof value.kind !== 'string') {
    throw invalid();
  }

  switch (value.kind) {
    case 'payload':
      if (!exactKeys(value, ['kind']) || post === null) {
        throw invalid();
      }

      return { kind: 'payload' };
    case 'none':
      if (!exactKeys(value, ['kind']) || post !== null) {
        throw invalid();
      }

      return { kind: 'none' };
    case 'moved-from':
      if (
        !exactKeys(value, ['kind', 'path']) ||
        post === null ||
        typeof value.path !== 'string' ||
        !value.path.startsWith(directory + '/')
      ) {
        throw invalid();
      }

      return { kind: 'moved-from', path: value.path };
    default:
      throw invalid();
  }
}

function validateDocuments(value: unknown): PlannedDocument[] {
  if (!Array.isArray(value) || value.length > DOCUMENT_BATCH_MAX_PATHS) {
    throw invalid();
  }

  return (value as unknown[]).map((entry): PlannedDocument => {
    if (
      !isRecord(entry) ||
      !exactKeys(entry, ['id', 'path', 'type', 'sha256', 'bytes'], ['type'])
    ) {
      throw invalid();
    }

    const state = validateState({ sha256: entry.sha256, bytes: entry.bytes });
    if (
      typeof entry.id !== 'string' ||
      !(DOCUMENT_ID.test(entry.id) || DERIVED_ID.test(entry.id)) ||
      typeof entry.path !== 'string' ||
      !validateDocumentPath(entry.path).ok ||
      (entry.type !== undefined &&
        (typeof entry.type !== 'string' || !CATALOGUE_ID.test(entry.type))) ||
      state === null
    ) {
      throw invalid();
    }

    return {
      id: entry.id,
      path: entry.path,
      ...(entry.type !== undefined ? { type: entry.type } : {}),
      sha256: state.sha256,
      bytes: state.bytes,
    };
  });
}

function validateIds(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length > DOCUMENT_BATCH_MAX_PATHS ||
    !value.every(
      (id: unknown) => typeof id === 'string' && (DOCUMENT_ID.test(id) || DERIVED_ID.test(id)),
    )
  ) {
    throw invalid();
  }

  return [...(value as string[])];
}

function validateFolders(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length > DOCUMENT_BATCH_MAX_PATHS ||
    !value.every((folder: unknown) => typeof folder === 'string' && validateFolderPath(folder).ok)
  ) {
    throw invalid();
  }

  return [...(value as string[])];
}

function validateTemplates(value: unknown): PlannedTemplate[] {
  if (!Array.isArray(value) || value.length > DOCUMENT_BATCH_MAX_PATHS) {
    throw invalid();
  }

  return (value as unknown[]).map((entry): PlannedTemplate => {
    if (
      !isRecord(entry) ||
      !exactKeys(entry, ['path', 'templateId', 'sha256']) ||
      typeof entry.path !== 'string' ||
      !validateDocumentPath(entry.path).ok ||
      typeof entry.templateId !== 'string' ||
      !CATALOGUE_ID.test(entry.templateId) ||
      typeof entry.sha256 !== 'string' ||
      !SHA256.test(entry.sha256)
    ) {
      throw invalid();
    }

    return { path: entry.path, templateId: entry.templateId, sha256: entry.sha256 };
  });
}

function validateRegistry(value: unknown): PlannedRegistry {
  if (!isRecord(value) || !exactKeys(value, ['documents', 'folders'])) {
    throw invalid();
  }

  if (!Array.isArray(value.documents)) {
    throw invalid();
  }

  const documents = (value.documents as unknown[]).map((entry) => {
    if (
      !isRecord(entry) ||
      !exactKeys(
        entry,
        ['id', 'path', 'type', 'baselineRevision', 'authoring', 'origin'],
        ['baselineRevision', 'authoring', 'origin'],
      ) ||
      (entry.authoring !== undefined && !isDocumentAuthoringRecord(entry.authoring)) ||
      (entry.origin !== undefined && !isRecordedDocumentOrigin(entry.origin)) ||
      typeof entry.id !== 'string' ||
      !DOCUMENT_ID.test(entry.id) ||
      typeof entry.path !== 'string' ||
      !validateDocumentPath(entry.path).ok ||
      typeof entry.type !== 'string' ||
      !CATALOGUE_ID.test(entry.type) ||
      (entry.baselineRevision !== undefined &&
        (typeof entry.baselineRevision !== 'string' || !SHA256.test(entry.baselineRevision)))
    ) {
      throw invalid();
    }

    return {
      ...(entry.authoring !== undefined
        ? {
            authoring: entry.authoring,
          }
        : {}),
      id: entry.id,
      path: entry.path,
      type: entry.type,
      ...(entry.baselineRevision !== undefined ? { baselineRevision: entry.baselineRevision } : {}),
      ...(entry.origin !== undefined ? { origin: entry.origin } : {}),
    };
  });

  return { documents, folders: validateFolders(value.folders) };
}
