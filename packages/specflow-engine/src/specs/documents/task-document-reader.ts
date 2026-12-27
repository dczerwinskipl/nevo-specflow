import type { Action, ContentKind, DocumentOrigin } from '@nevo/specflow-contracts/documents';

import type { SpecFlowEngine } from '../../application';
import { isBroughtFile, originOf } from '../document-origin';
import type { ManifestDocument } from '../model';
import { mapBounded } from '../../concurrency';
import { sha256Hex } from '../../hash';
import { deriveUnclassifiedDocumentId } from '../document-rules/document-ids';
import { isEditable } from './content-kinds';
import { advisoryPolicyReason } from './advisory-policy';
import { readCommitPolicyMode } from './commit-policy';
import { contentStateOf, type DocumentContentState } from './content-state';
import { isReservedContainerPath, isRequiredDocument } from './changes/plan/container';
import { listSpecificationFiles } from './directory-scan';
import { loadDocumentContainer } from './loaded-specification';
import { observe } from './observation';
import { resolveReadOptions, type DocumentReadOptions } from './read-options';
import {
  availabilityContextOf,
  availabilityOf,
  registryEntryAvailability,
  type AvailabilityContext,
} from './reads/action-availability';
import { treeAttemptCommitOf } from './reads/attempt-commit';
import { commitSubjectOf, readDocumentCommitView } from './reads/commit-reader';
import { commitReadOptions } from './tree-reader';

const OBSERVATION_CONCURRENCY = 8;

/** One document of a Task as {@link readTaskDocuments} lists it. */
export interface TaskDocumentListing {
  readonly id: string;
  /** Relative to the Task folder. */
  readonly path: string;
  readonly type?: string;
  /** `unclassified`: a file in the Task folder its registry does not name (derived `u-` id). */
  readonly classification: 'registered' | 'unclassified';
  /** The required `task` document: it cannot be deleted or renamed. */
  readonly required: boolean;
  /** A file another document brought along, such as a photograph of a mock. */
  readonly brought?: true;
  /** What the file holds (`contentStateOf`); registered documents with a (readable) file only. */
  readonly contentState?: DocumentContentState;
  /** Where the content came from, while the file still is that content (`originOf`). */
  readonly origin?: DocumentOrigin;
  /**
   * Read with `actions` only, for a registered document with a (readable) file: whether accepting
   * its initial content is available now, with the reason when not (the document tree's rule).
   */
  readonly actions?: { readonly acceptInitial: Action; readonly retype: Action };
  /** Absent for a registered document without a (readable) file. */
  readonly file?: {
    readonly kind: ContentKind;
    readonly mediaType: string;
    readonly size: number;
    /** The revision a save names as `expectedRevision`. */
    readonly revision: string;
    readonly editable: boolean;
  };
}

export interface TaskDocuments {
  readonly specId: string;
  readonly taskId: string;
  /** sha256 of the `task.yaml` bytes the registry was read from. */
  readonly registryRevision: string;
  /** False when the Specification is archived: nothing can be changed. */
  readonly writable: boolean;
  /** Registered documents in registry order, then unclassified files by path. */
  readonly documents: readonly TaskDocumentListing[];
}

/**
 * The documents of one Task (T5): its registry (`task.yaml` `documents[]`) and the files of its
 * folder, observed exactly like the planning snapshot observes them, so a listed `revision` is the
 * one a save compares. No lock, no Git. A Task the index does not list is `DOCUMENT_NOT_FOUND`.
 */
export async function readTaskDocuments(
  engine: SpecFlowEngine,
  specId: string,
  taskId: string,
  options: DocumentReadOptions & {
    /**
     * Also say what may be done with each document now (`TaskDocumentListing.actions`): reads the
     * Specification's open commits and attempt holds, as the document tree does. Off by default.
     */
    readonly actions?: boolean;
  } = {},
): Promise<TaskDocuments> {
  const resolved = resolveReadOptions(options);
  const loaded = await loadDocumentContainer(engine, { kind: 'task', specId, taskId }, resolved.fs);
  const listed = await listSpecificationFiles(loaded.rootDir);
  const registered = loaded.manifest.documents;
  const registeredPaths = new Set(registered.map((document) => document.path));
  const unclassified = listed.paths
    .filter(
      (path) => !registeredPaths.has(path) && !isReservedContainerPath(loaded.container, path),
    )
    .sort();
  const observations = await mapBounded(
    [...registered.map((document) => document.path), ...unclassified],
    OBSERVATION_CONCURRENCY,
    (path) => observe(loaded, path, resolved),
  );
  const files = new Map(
    observations.flatMap((observation) =>
      observation.kind === 'file' ? [[observation.file.path, observation.file] as const] : [],
    ),
  );
  const writable = loaded.location === 'active';
  const availability = options.actions
    ? await availabilityContextFor(engine, loaded, options)
    : undefined;
  // Specification-relative: the commits and holds name the Task's files by that path.
  const inSpecification = (path: string) => `tasks/${taskId}/${path}`;
  const fileOf = (path: string): TaskDocumentListing['file'] => {
    const file = files.get(path);

    return file === undefined
      ? undefined
      : {
          kind: file.kind,
          mediaType: file.mediaType,
          size: file.size,
          revision: file.revision,
          editable: writable && isEditable(file),
        };
  };

  const listing = (
    entry: Omit<TaskDocumentListing, 'file' | 'contentState' | 'origin'>,
    registered?: Pick<ManifestDocument, 'baselineRevision' | 'origin'>,
  ): TaskDocumentListing => {
    const file = fileOf(entry.path);
    if (file === undefined) {
      return entry;
    }

    return {
      ...entry,
      ...(registered !== undefined
        ? {
            contentState: contentStateOf(registered, file.revision),
            ...originOf(registered, file.revision),
          }
        : {}),
      ...(registered !== undefined && availability !== undefined
        ? {
            actions: {
              acceptInitial: registryEntryAvailability(
                availability,
                inSpecification(entry.path),
                inSpecification(loaded.registryFile),
              ),
              retype: entry.required
                ? availabilityOf(
                    availability,
                    { kind: 'file', path: inSpecification(entry.path) },
                    { kind: 'refused', reason: 'protected' },
                  )
                : registryEntryAvailability(
                    availability,
                    inSpecification(entry.path),
                    inSpecification(loaded.registryFile),
                  ),
            },
          }
        : {}),
      file,
    };
  };

  return {
    specId,
    taskId,
    registryRevision: sha256Hex(loaded.manifestBytes),
    writable,
    documents: [
      ...registered.map((document) =>
        listing(
          {
            id: document.id,
            path: document.path,
            type: document.type,
            classification: 'registered',
            required: isRequiredDocument(loaded.container, document),
            ...(isBroughtFile(document) ? { brought: true as const } : {}),
          },
          document,
        ),
      ),
      // A file that vanished since the listing is not reported.
      ...unclassified
        .filter((path) => files.has(path))
        .map((path) =>
          listing({
            id: deriveUnclassifiedDocumentId(path),
            path,
            classification: 'unclassified',
            required: false,
          }),
        ),
    ],
  };
}

/** What the document tree reads to say whether a write is available now, for the Task's files. */
async function availabilityContextFor(
  engine: SpecFlowEngine,
  loaded: Awaited<ReturnType<typeof loadDocumentContainer>>,
  options: DocumentReadOptions,
): Promise<AvailabilityContext> {
  const policyReason = await advisoryPolicyReason(engine, loaded.workspaceRoot);
  const subject = commitSubjectOf(loaded);
  const commits = await readDocumentCommitView(
    engine.context,
    subject,
    commitReadOptions(
      options,
      resolveReadOptions(options).now,
      await readCommitPolicyMode(engine.context),
    ),
  );
  // As the tree: an archived Specification is read-only whatever waits, and an invalid Git policy
  // already refuses every write (reading the holds would throw on it).
  const attemptCommit =
    loaded.location === 'active' && policyReason !== 'git-policy-invalid'
      ? treeAttemptCommitOf(
          await engine.attemptCommitHolds?.(loaded.workspaceId),
          subject.directory,
        )
      : undefined;

  return availabilityContextOf({
    archived: loaded.location === 'archive',
    ...(policyReason !== undefined ? { policyReason } : {}),
    commits,
    ...(attemptCommit !== undefined ? { attemptCommit } : {}),
  });
}
