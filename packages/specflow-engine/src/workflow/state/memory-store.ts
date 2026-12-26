import { randomUUID } from 'node:crypto';

import { sha256Hex } from '../../hash';
import { foldPathKey } from '../../specs/document-rules/document-paths';
import { canonicalJson } from '../../specs/definitions/resolved-catalogue';
import { serializeTaskIndex, serializeTaskManifest } from '../../tasks/resource/codec';
import { TASK_MANIFEST_FILE, type TaskIndex, type TaskManifest } from '../../tasks/resource/model';

import { WorkflowError } from '../errors';
import { serializeAgentNote, serializeAgentNoteEvent } from './note-codec';
import { noteFilesOf } from './note-files';
import { byRunAndFinding, type FindingDecision } from './finding-decision';
import { serializeFindingDecision, serializeRunRecord } from './codec';
import type { SpecificationExecutionRecord, TaskRunRecord } from './model';
import type {
  AgentNoteFiles,
  AppliedExecutionChange,
  ExecutionSnapshot,
  Versioned,
  WorkflowStore,
} from './store';
import { parseRunProfile, serializeRunProfile } from './run-profile';
import { assertNewRunCarriesDefinition } from './run-workflow';
import {
  assertChangeIdentity,
  decidedAlready,
  assertNoNewIssues,
  nextExecutionState,
  stateOfSnapshot,
  validateExecutionState,
} from './validate';

interface SpecState {
  specification?: Versioned<SpecificationExecutionRecord>;
  index?: Versioned<TaskIndex>;
  /** Every manifest, also of a folder the index does not list. */
  manifests: Map<string, Versioned<TaskManifest>>;
  runs: Map<string, Versioned<TaskRunRecord>>;
  /** The other files of the Task folders: Task id → folded path → text. */
  documents: Map<string, Map<string, string>>;
  /** The owner's finding decisions by `<taskId>/<finding>` (an empty Task id: the Specification). */
  findingDecisions: Map<string, FindingDecision>;
  /** The agent profile texts by `<taskId>/<sha256>` (an empty Task id: the Specification). */
  profiles: Map<string, string>;
  /** The agent notes by id, as stored (their text). */
  notes: Map<string, string>;
  /** The events of the notes' lifecycle by `<noteId>.<eventId>`, as stored (their text). */
  noteEvents: Map<string, string>;
}

const versioned = <T>(value: T): Versioned<T> => ({
  value: structuredClone(value),
  revision: sha256Hex(canonicalJson(value)),
});

const decisionKey = (decision: Pick<FindingDecision, 'taskId' | 'finding'>): string =>
  `${decision.taskId ?? ''}/${decision.finding}`;

const profileKey = (taskId: string | undefined, sha256: string): string =>
  `${taskId ?? ''}/${sha256}`;

/** Run `operation` so that a failure rejects, as the filesystem store's do. */
const settled = <T>(operation: () => T): Promise<T> => Promise.resolve().then(operation);

/**
 * An in-memory {@link WorkflowStore} with the same revision, identity, coherence
 * ({@link validateExecutionState}), issue and codec checks before any write as the filesystem store;
 * the shared contract is `./store-contract.test-support.ts`. A Task folder exists while it holds its
 * manifest or a document. Production store of the demo Runtime (`openInMemoryWorkflow`); it keeps
 * only the current state, and a read never adds a Specification to it.
 */
export function createMemoryWorkflowStore(): WorkflowStore & {
  /** The text of a file of a Task folder (`task.md` as created, or as last saved). */
  readonly document: (specId: string, taskId: string, path: string) => string | undefined;
  /**
   * Replace the text of an existing file of a Task folder: the Documents capability's save of a
   * Task document, as a project writes the file in the folder. The file goes with the Task.
   */
  readonly saveDocument: (specId: string, taskId: string, path: string, text: string) => void;
} {
  const specs = new Map<string, SpecState>();
  const emptyState = (): SpecState => ({
    manifests: new Map(),
    runs: new Map(),
    documents: new Map(),
    findingDecisions: new Map(),
    profiles: new Map(),
    notes: new Map(),
    noteEvents: new Map(),
  });
  /** The state to read: the stored one, or an empty one that is not stored. */
  const readState = (specId: string): SpecState => specs.get(specId) ?? emptyState();
  /** The state to write: stored on first use. */
  const stateOf = (specId: string): SpecState => {
    const existing = specs.get(specId);
    if (existing) {
      return existing;
    }

    const created = emptyState();
    specs.set(specId, created);

    return created;
  };

  const check = (current: Versioned<unknown> | undefined, expected: string | null) => {
    if ((current?.revision ?? null) !== expected) {
      throw new WorkflowError('WORKFLOW_STATE_CONFLICT', 'The record changed meanwhile.');
    }
  };

  const folderIds = (state: SpecState) =>
    [
      ...new Set([
        ...state.manifests.keys(),
        ...[...state.documents].filter(([, files]) => files.size > 0).map(([taskId]) => taskId),
      ]),
    ].sort();

  const snapshotOf = (specId: string, state: SpecState): ExecutionSnapshot => {
    const snapshot: ExecutionSnapshot = structuredClone({
      specId,
      ...(state.specification ? { specification: state.specification } : {}),
      ...(state.index ? { index: state.index } : {}),
      manifests: (state.index?.value.tasks ?? []).flatMap(({ id }) => {
        const manifest = state.manifests.get(id);

        return manifest ? [manifest] : [];
      }),
      runs: [...state.runs.values()].sort((left, right) =>
        left.value.taskId < right.value.taskId ? -1 : 1,
      ),
      ...(state.findingDecisions.size > 0
        ? { findingDecisions: [...state.findingDecisions.values()].sort(byRunAndFinding) }
        : {}),
      folders: folderIds(state),
      issues: [],
    });

    return { ...snapshot, issues: validateExecutionState(specId, stateOfSnapshot(snapshot)) };
  };

  return {
    document: (specId, taskId, path) =>
      specs.get(specId)?.documents.get(taskId)?.get(foldPathKey(path)),
    saveDocument(specId, taskId, path, text) {
      const files = specs.get(specId)?.documents.get(taskId);
      if (files?.get(foldPathKey(path)) === undefined) {
        throw new WorkflowError(
          'WORKFLOW_SUBJECT_NOT_FOUND',
          `The Task folder holds no "tasks/${taskId}/${path}".`,
        );
      }

      files.set(foldPathKey(path), text);
    },
    read: (specId) => settled(() => snapshotOf(specId, readState(specId))),
    readNotes: (specId) =>
      settled((): AgentNoteFiles => {
        const state = readState(specId);

        return noteFilesOf(
          [
            ...[...state.notes].map(([noteId, text]) => ({ name: `${noteId}.yaml`, noteId, text })),
            ...[...state.noteEvents].map(([key, text]) => {
              const [noteId = '', eventId = ''] = key.split('.');

              return { name: `${key}.yaml`, noteId, eventId, text };
            }),
          ],
          '.execution/notes',
        );
      }),
    readRunProfile: (specId, { taskId }, sha256) =>
      settled(() => {
        const text = readState(specId).profiles.get(profileKey(taskId, sha256));

        return text === undefined ? undefined : parseRunProfile(text, sha256);
      }),
    taskFolderExists: (specId, taskId) =>
      settled(() =>
        folderIds(readState(specId)).some((id) => foldPathKey(id) === foldPathKey(taskId)),
      ),
    taskFiles: (specId, taskId) =>
      settled(() => {
        const state = readState(specId);

        // Paths are kept folded (lower case), as the store compares them.
        return [
          ...(state.manifests.has(taskId) ? [TASK_MANIFEST_FILE] : []),
          ...(state.documents.get(taskId)?.keys() ?? []),
        ].sort();
      }),
    apply: (specId, change) =>
      settled((): AppliedExecutionChange => {
        assertChangeIdentity(change);
        const state = stateOf(specId);
        const snapshot = snapshotOf(specId, state);
        change.verifySnapshot?.(snapshot);
        if (change.specification) {
          check(state.specification, change.specification.expected);
        }

        if (change.index) {
          check(state.index, change.index.expected);
        }

        for (const write of change.manifests ?? []) {
          check(state.manifests.get(write.taskId), write.expected);
        }

        for (const write of change.runs ?? []) {
          check(state.runs.get(write.taskId), write.expected);
        }

        for (const write of change.documents ?? []) {
          const existing = state.documents.get(write.taskId)?.get(foldPathKey(write.path));
          if (write.expected !== undefined) {
            if (existing === undefined || sha256Hex(existing) !== write.expected) {
              throw new WorkflowError(
                'WORKFLOW_STATE_CONFLICT',
                'The execution state changed meanwhile.',
              );
            }
          } else if (write.text !== null && existing !== undefined) {
            throw new WorkflowError(
              'WORKFLOW_STATE_CORRUPT',
              `The Task folder holds "tasks/${write.taskId}/${write.path}" already.`,
            );
          }
        }

        for (const decision of change.findingDecisions ?? []) {
          if (state.findingDecisions.has(decisionKey(decision))) {
            throw decidedAlready(decision);
          }

          serializeFindingDecision(specId, decision);
        }

        for (const note of change.notes ?? []) {
          if (state.notes.has(note.id)) {
            throw new WorkflowError(
              'WORKFLOW_STATE_CONFLICT',
              `The agent note "${note.id}" exists already.`,
            );
          }
        }

        for (const event of change.noteEvents ?? []) {
          if (state.noteEvents.has(`${event.noteId}.${event.id}`)) {
            throw new WorkflowError(
              'WORKFLOW_STATE_CONFLICT',
              `The change "${event.id}" of the agent note "${event.noteId}" exists already.`,
            );
          }
        }

        const profileTexts = (change.profiles ?? []).map(
          (profile) =>
            [profileKey(profile.taskId, profile.sha256), serializeRunProfile(profile)] as const,
        );
        const noteTexts = (change.notes ?? []).map(
          (note) => [note.id, serializeAgentNote(note)] as const,
        );
        const eventTexts = (change.noteEvents ?? []).map(
          (event) => [`${event.noteId}.${event.id}`, serializeAgentNoteEvent(event)] as const,
        );

        for (const [stored, next] of [
          ...(change.specification
            ? [[state.specification, change.specification.next.run] as const]
            : []),
          ...(change.runs ?? []).map(
            (write) => [state.runs.get(write.taskId), write.next.run] as const,
          ),
        ]) {
          if (!stored) {
            assertNewRunCarriesDefinition(next);
          }
        }

        if (change.specification) {
          serializeRunRecord(change.specification.next, state.specification?.value.run);
        }

        if (change.index) {
          serializeTaskIndex(change.index.next);
        }

        for (const write of change.manifests ?? []) {
          if (write.next !== null) {
            serializeTaskManifest(write.next);
          }
        }

        for (const write of change.runs ?? []) {
          serializeRunRecord(write.next, state.runs.get(write.taskId)?.value.run);
        }

        assertNoNewIssues(
          snapshot.issues,
          validateExecutionState(specId, nextExecutionState(stateOfSnapshot(snapshot), change)),
        );

        if (change.specification) {
          state.specification = versioned(change.specification.next);
        }

        if (change.index) {
          state.index = versioned(change.index.next);
        }

        for (const write of change.manifests ?? []) {
          if (write.next === null) {
            state.manifests.delete(write.taskId);
          } else {
            state.manifests.set(write.taskId, versioned(write.next));
          }
        }

        for (const write of change.documents ?? []) {
          const files = state.documents.get(write.taskId) ?? new Map<string, string>();
          if (write.text === null) {
            files.delete(foldPathKey(write.path));
          } else {
            files.set(foldPathKey(write.path), write.text);
          }

          state.documents.set(write.taskId, files);
        }

        for (const write of change.runs ?? []) {
          state.runs.set(write.taskId, versioned(write.next));
        }

        for (const decision of change.findingDecisions ?? []) {
          state.findingDecisions.set(decisionKey(decision), structuredClone(decision));
        }

        for (const [key, text] of profileTexts) {
          state.profiles.set(key, text);
        }

        for (const [id, text] of noteTexts) {
          state.notes.set(id, text);
        }

        for (const [key, text] of eventTexts) {
          state.noteEvents.set(key, text);
        }

        // No pending change to recover: a change is applied whole or not at all.
        const writes =
          change.specification !== undefined ||
          change.index !== undefined ||
          (change.manifests ?? []).length > 0 ||
          (change.runs ?? []).length > 0 ||
          (change.documents ?? []).length > 0 ||
          (change.findingDecisions ?? []).length > 0 ||
          noteTexts.length > 0 ||
          eventTexts.length > 0;

        return writes ? { operationId: change.operationId ?? randomUUID() } : {};
      }),
  };
}
