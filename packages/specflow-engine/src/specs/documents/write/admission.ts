import { join } from 'node:path';

import type { SpecFlowEngine } from '../../../application';
import { openVersionControl } from '../../../version-control';
import type { CommitPort } from '../../../version-control/commits/port';
import { sha256Hex } from '../../../hash';
import { FileChangedDuringOpen, nodeVerifiedFs } from '../../document-rules/verified-file';
import { CASE_ONLY_RENAME_MESSAGE, documentChangeError } from '../changes/errors';
import { planDocumentChange } from '../changes/plan';
import { resolveDocument, type PlanResult } from '../changes/plan/draft';
import { broughtFiles } from '../changes/plan/put';
import type { DocumentChangeRequest, DocumentWriteRequest } from '../changes/plan/request';
import { manifestPathOf } from '../changes/plan/model';
import type { PlanningSnapshot } from '../changes/plan/snapshot';
import { isLoadedSpecification, type DocumentContainerRef } from '../loaded-specification';
import type { DocumentReadOptions } from '../read-options';
import { folderRevisionOf } from './folder-revision';
import {
  admitGitCommit,
  isAgentAttemptExecution,
  type GitAdmission,
  type GitPreflightOptions,
} from './git-preflight';
import { assertTaskScopeWritable } from './task-scope';
import { findManifestBaseline, assertManifestNotDirty } from './manifest-dirty';
import { nodeDocumentFileOps } from './file-effects';
import { assertPlanFitsWindows, type WindowsPathBoundOptions } from './path-bound';
import { planRemovesAnAliasedEntry } from './physical-aliases';
import {
  readContainerSnapshot,
  readTargetMetadataSnapshot,
  type ContainerSnapshot,
} from './snapshot';
import { getProjectCatalogue } from '../../../definitions/process-catalogue';
import { BUSY_RETRY_AFTER_MS } from './reservation-guard';
import {
  asPlannerRequest,
  namesTemplates,
  templatesUnavailable,
  type TemplateResolver,
} from './template-port';

export interface DocumentAdmissionOptions {
  readonly operationId?: string;
  /** Filesystem, memo and clock seams of the readers. */
  readonly read?: DocumentReadOptions;
  readonly windows?: WindowsPathBoundOptions;
  /**
   * Planner seam: the catalogue revision a template create or retype is compared with. Admission
   * itself resolves the project catalogue and uses its revision.
   */
  readonly currentCatalogueRevision?: string;
  /** Active project document type ids (resolved automatically for `retype` when omitted). */
  readonly validDocumentTypes?: ReadonlySet<string>;
  /** Renders template entries of a create; supplied by the composition. */
  readonly templates?: TemplateResolver;
  /** The commit port (defaults to the Engine's own). */
  readonly commits?: CommitPort;
  readonly git?: GitPreflightOptions;
  /**
   * The agent execution whose Turn makes the write (the writer's own option): a Turn of an agent
   * attempt records its write uncommitted for the attempt commit, whatever the commit policy (D15).
   */
  readonly ownedExecution?: { readonly operationId: string };
}

/**
 * A request that passed admission: the plan to reserve, the content to make durable first, and
 * what the reservation must re-check under the control lock. Nothing was written to get here.
 */
export interface AdmittedDocumentChange extends ContainerSnapshot, PlanResult {
  /** sha256 of the manifest bytes the plan was made from (the reservation compares it). */
  readonly manifestSha256: string;
  readonly git: GitAdmission;
}

/**
 * Admission of a document change (ADR 0016; nothing is written, no journal, no
 * claim). Authorization is the Runtime's. In order: the Specification is resolved and read once,
 * `archive/` is refused, the request is planned against that read (input, limits, content rules,
 * path rules, collisions, protection of `overview`, every `expectedRevision`), the Windows path bound
 * holds, a Task attempt changes its Task's `task.md` only when its step allows it (`./task-scope.ts`), `SPEC_MANIFEST_DIRTY` is judged for a registry-changing plan, and with Git enabled the commit
 * port's preflight passes (cached for 2 s while the stat signatures hold).
 *
 * Git processes: none with Git disabled; none on a cache hit; a miss costs the preflight (five, six
 * above 100 paths); a registry-changing request with no pending manifest change adds the manifest's
 * path facts (two). The caller re-checks `manifestSha256` under the lock and re-plans once.
 */
export async function admitDocumentChange(
  engine: SpecFlowEngine,
  target: DocumentContainerRef,
  written: DocumentWriteRequest,
  options: DocumentAdmissionOptions = {},
): Promise<AdmittedDocumentChange> {
  const request = asPlannerRequest(written);
  const observeSnapshot =
    request.action === 'retype'
      ? readTargetMetadataSnapshot(engine, target, request.documentId, options.read)
      : readContainerSnapshot(engine, target, options.read, (snapshot) =>
          pathsNeedingContentHash(snapshot, request),
        );
  const observed = await observeSnapshot.catch((error: unknown) => {
    if (error instanceof FileChangedDuringOpen) {
      throw documentChangeError(
        'busy-source-changed',
        'A document changed during admission; read it again before retrying.',
        { retryAfterMs: BUSY_RETRY_AFTER_MS },
      );
    }

    throw error;
  });
  const { loaded, snapshot } = observed;
  if (loaded.location !== 'active') {
    throw documentChangeError('archived', 'The Specification is archived and read-only.');
  }

  // A template entry is rendered from the project catalogue of the Project Home before planning.
  let planned = request;
  let catalogueRevision = options.currentCatalogueRevision;
  let validDocumentTypes = options.validDocumentTypes;
  if (
    request.action === 'retype' &&
    (catalogueRevision === undefined || validDocumentTypes === undefined)
  ) {
    const project = await getProjectCatalogue(engine);
    catalogueRevision ??= project.catalogue.revision;
    validDocumentTypes ??= new Set(project.catalogue.documentTypes.map((entry) => entry.id));
  }

  if (namesTemplates(written)) {
    // Templates belong to the Specification archetypes; a Task document is created from its content.
    if (options.templates === undefined || !isLoadedSpecification(loaded)) {
      throw templatesUnavailable();
    }

    const resolved = await options.templates(engine, loaded.manifest, written);
    planned = resolved.request;
    catalogueRevision = resolved.catalogueRevision;
  }

  const result = planDocumentChange(snapshot, planned, {
    ...(options.operationId ? { operationId: options.operationId } : {}),
    folderRevision: (folder) => folderRevisionOf(folder, snapshot.files, snapshot.manifest),
    ...(catalogueRevision !== undefined ? { currentCatalogueRevision: catalogueRevision } : {}),
    ...(validDocumentTypes !== undefined ? { validDocumentTypes } : {}),
  });
  assertPlanFitsWindows(loaded.workspaceRoot, result.plan, options.windows);
  // A Task attempt's step decides whether it may change the Task's scope (`task.md`).
  await assertTaskScopeWritable(engine, target, result.plan, options.ownedExecution);
  // The file system, not the platform, decides whether a removed path is another planned path (a
  // case-only rename on a volume that ignores case): refused before any journal or file exists.
  const specDir = join(loaded.workspaceRoot, ...result.plan.directory.split('/'));
  const verified = options.read?.fs ?? nodeVerifiedFs;
  const probe = {
    lstat: (path: string) => verified.lstat(path),
    list: (path: string) => nodeDocumentFileOps.list(path),
  };
  if (await planRemovesAnAliasedEntry(probe, specDir, result.plan)) {
    throw documentChangeError('case-only-rename', CASE_ONLY_RENAME_MESSAGE);
  }

  const commits = options.commits ?? openVersionControl(engine).commits;
  const manifestPath = manifestPathOf(result.plan);
  const changesManifest = result.plan.paths.some((path) => path.path === manifestPath);
  const paths = result.plan.paths.map((path) => path.path);

  const git =
    result.plan.paths.length === 0
      ? ({ enabled: false } as const)
      : await admitGitCommit(
          engine,
          commits,
          loaded.workspaceRoot,
          paths,
          options.git,
          await isAgentAttemptExecution(engine.context, options.ownedExecution?.operationId),
        );
  // A Task's `task.yaml` is also written by the Specification execution store, whose writes are
  // committed as `workflow` operations (`./execution-state.ts`) and may be uncommitted (auto-commit
  // off, or a stop before they were recorded): it is not judged dirty. The whole-file revision checked
  // again under the control lock and the mutual exclusion with that store (D03) protect it instead.
  if (changesManifest && loaded.container.kind === 'specification') {
    const baseline = await findManifestBaseline(engine.context, {
      workspaceId: loaded.workspaceId,
      specId: loaded.specId,
      manifestPath,
    });
    let cleanInGit: boolean | undefined;
    if (baseline.kind !== 'operation' && git.enabled) {
      try {
        const [fact] = await commits.pathFacts(loaded.workspaceRoot, [manifestPath]);
        cleanInGit = fact !== undefined && fact.working === fact.head;
      } catch (error) {
        // Without preflight (auto-commit off) the repository may be unreadable (an unborn branch):
        // then HEAD cannot vouch for the manifest and the ledger baseline stands on its own.
        if (git.mode === 'auto') {
          throw error;
        }
      }
    }

    assertManifestNotDirty({
      diskSha256: sha256Hex(loaded.manifestBytes),
      baseline,
      ...(cleanInGit !== undefined ? { cleanInGit } : {}),
    });
  }

  return { ...observed, ...result, manifestSha256: sha256Hex(loaded.manifestBytes), git };
}

/**
 * Files whose content hash the plan needs although their revision is a signature: the ones the
 * request replaces, renames, moves, deletes or classifies, and everything under a folder it names.
 */
function pathsNeedingContentHash(
  snapshot: PlanningSnapshot,
  request: DocumentChangeRequest,
): readonly string[] {
  const document = (documentId: string): string[] => {
    const resolved = resolveDocument(snapshot, documentId);
    if (resolved === undefined) {
      return [];
    }

    return [resolved.kind === 'registered' ? resolved.entry.path : resolved.file.path];
  };

  const under = (folder: string): string[] =>
    snapshot.files.filter((file) => file.path.startsWith(folder + '/')).map((file) => file.path);
  switch (request.action) {
    case 'save':
    case 'classify':
    case 'retype':
    case 'authoring':
    case 'accept-initial':
      return document(request.documentId);
    case 'save-all':
      return request.documents.flatMap((entry) => document(entry.documentId));
    case 'put':
      return request.documents.flatMap(({ path, files }) => [
        path,
        ...(files ?? []).map((file) => file.path),
        ...(files ? broughtFiles(snapshot, path).map((file) => file.path) : []),
      ]);
    case 'create':
    case 'folder':
      return [];
    case 'rename':
    case 'move':
    case 'delete':
      return request.target.kind === 'document'
        ? document(request.target.documentId)
        : under(request.target.path);
    default: {
      const exhaustive: never = request;

      return exhaustive;
    }
  }
}
