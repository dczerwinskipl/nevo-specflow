import { WorkflowError } from '../../errors';
import {
  AGENT_CONTEXT_ENTRIES_MAX,
  AGENT_CONTEXT_HASHED_BYTES_MAX,
  AGENT_CONTEXT_REFERENCE_BYTES_MAX,
} from '../../limits';
import type { ExecutionTask, WorkflowSubject } from '../../state/model';
import type { GateScopeRef } from '../../gates/evaluate';
import { effectiveContextOf } from '../../operations/task-policy';
import type { WorkflowDependencies } from '../../operations/loaded-execution';
import type { TaskContextEntry } from '../../../tasks/resource/model';
import { compileAgentContext } from './compile';
import type {
  PriorAttemptCommit,
  PriorInterruption,
  RefusedFindings,
} from '../../operations/prior-work';
import type {
  AgentStepContext,
  ContextArchetype,
  ContextDocument,
  ContextDocumentType,
  ContextEntryFact,
  ContextFileFact,
  ContextProfile,
  HashBudget,
} from '../../operations/agent-step-context';

/**
 * What the agent context reads outside the execution store. Production reads the Specification's
 * documents, the project catalogue and the checkout (`engine-source.ts`); tests answer from memory.
 * Paths are relative to the workspace the Turn runs in. Nothing here writes.
 */
export interface AgentContextSource {
  /** The registered documents of the Specification and, for a Task, of the Task (registry order). */
  documents(subject: WorkflowSubject): Promise<readonly ContextDocument[]>;
  /** The document types the agent may register, in id order, and the Specification's archetype. */
  catalogue(specId: string): Promise<{
    readonly documentTypes: readonly ContextDocumentType[];
    readonly archetype?: ContextArchetype;
  }>;
  /**
   * The file of a registered document; absent when the registered document has no file. With
   * `section`, the fact of that section (`fileFact`).
   */
  documentFile(
    scope: GateScopeRef,
    documentId: string,
    budget: HashBudget,
    section?: string,
  ): Promise<ContextFileFact | undefined>;
  /**
   * What a `path` reference names in the checkout: a file (`path`, digest), or a folder or glob (the
   * digest of its sorted file list); absent when it does not resolve. Hashing spends `budget`. With
   * `section` (a project document's file), only a single file, and the fact of that section.
   */
  checkoutFile(
    specId: string,
    path: string,
    budget: HashBudget,
    section?: string,
  ): Promise<ContextFileFact | undefined>;
  /**
   * One regular file of the checkout by its exact path, never a folder or a glob (the agent
   * profile): absent when the path names no such file. `spelled` is the path as the checkout spells
   * it when its letter case differs, which a case-insensitive filesystem would accept and Linux not.
   */
  singleFile(
    specId: string,
    path: string,
    budget: HashBudget,
  ): Promise<(ContextFileFact & { readonly spelled?: string }) | undefined>;
  /**
   * The text of that file while it still is the one of digest `sha256` (`singleFile`); absent once it
   * changed.
   */
  singleFileText(specId: string, path: string, sha256: string): Promise<string | undefined>;
  /**
   * The text of `path` in the `HEAD` of the Specification's checkout; absent when it is not there or
   * Git cannot tell. Never throws.
   */
  committedText(specId: string, path: string): Promise<string | undefined>;
  /**
   * The instructions the agent archetype `archetypeId` has in the `HEAD` of the Project Home, where
   * the definitions belong; absent as for `committedText`. Never throws.
   */
  committedInstructions(archetypeId: string): Promise<string | undefined>;
  /**
   * The commits of the agent attempts `attemptIds` of the Specification, from their local journals
   * (`attemptCommitOf`), by attempt id: `unknown` when this Project Home has no journal of one. One
   * batch: the Specification is resolved once. Lock-free.
   */
  attemptCommits(
    specId: string,
    attemptIds: readonly string[],
  ): Promise<ReadonlyMap<string, PriorAttemptCommit>>;
  /**
   * What the journals of the interrupted attempts among `attemptIds` tell beyond their commits
   * (`priorInterruptionOf`), by attempt id; none for another attempt or one without a journal here.
   * Absent: none is read.
   */
  interruptions?(
    specId: string,
    attemptIds: readonly string[],
  ): Promise<ReadonlyMap<string, PriorInterruption>>;
  /**
   * What the refused finishes of the attempts `attemptIds` said about findings (`refusedFindingsOf`),
   * by attempt id; none for an attempt without one or without a readable journal here. Absent: none
   * is read.
   */
  refusedFindings?(
    specId: string,
    attemptIds: readonly string[],
  ): Promise<ReadonlyMap<string, RefusedFindings>>;
}

/** The agent profile a step's agent archetype names (`profile`, a repository-relative path). */
export interface ProfileReference {
  readonly archetype: string;
  readonly path: string;
}

/**
 * The agent data of a subject's step context: read the facts (inside the caller's `serialize`),
 * then compile them. For a Task the effective context list (explicit or default) is resolved entry by
 * entry, in its declared order. `profile`, the step's agent profile, is resolved in the checkout the
 * Turn works in; a profile that is not a file there refuses the context (`WORKFLOW_NOT_CONFIGURED`).
 */
export async function gatherAgentContext(
  dependencies: Pick<WorkflowDependencies, 'references'>,
  source: AgentContextSource,
  subject: WorkflowSubject,
  task: ExecutionTask | undefined,
  profile?: ProfileReference,
): Promise<AgentStepContext> {
  const [documents, catalogue, resolvedProfile] = await Promise.all([
    source.documents(subject),
    source.catalogue(subject.specId),
    profile ? resolveAgentProfile(source, subject.specId, profile) : undefined,
  ]);
  const list = task ? (await effectiveContextOf(dependencies, task.specId, task)).entries : [];
  if (list.length > AGENT_CONTEXT_ENTRIES_MAX) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      `The agent context is over its budget: ${String(list.length)} context entries (at most ${String(AGENT_CONTEXT_ENTRIES_MAX)} entries).`,
    );
  }

  const entries = task
    ? await resolveEntries(dependencies, source, task, list, {
        remaining: AGENT_CONTEXT_HASHED_BYTES_MAX,
      })
    : undefined;

  return compileAgentContext({
    documents,
    ...catalogue,
    ...(resolvedProfile ? { profile: resolvedProfile } : {}),
    ...(task && entries ? { taskId: task.taskId, entries } : {}),
  });
}

/**
 * The agent profile as a file of the checkout: one regular file inside it (a symbolic link, a
 * folder, a missing file or a path that resolves outside the checkout is not one), spelled with the
 * letter case of the file, with its digest. Never silently left out: the agent would be told to
 * follow instructions it cannot read. Read-only; refuses `WORKFLOW_NOT_CONFIGURED`.
 */
export async function resolveAgentProfile(
  source: AgentContextSource,
  specId: string,
  profile: ProfileReference,
): Promise<ContextProfile> {
  const fact = await source.singleFile(specId, profile.path, {
    remaining: AGENT_CONTEXT_REFERENCE_BYTES_MAX,
  });
  const where = `The agent profile of the archetype "${profile.archetype}", ${profile.path},`;
  if (!fact) {
    throw new WorkflowError(
      'WORKFLOW_NOT_CONFIGURED',
      `${where} is not a file in the Specification's checkout (it is missing, a folder, a symbolic link or outside the repository), so the agent cannot read it. The Specification's branch may be older than the project's definitions. Update the branch from its integration branch (Update branch on the Repository page, or \`nevo-specflow specs branch update\`), add the file if no branch has it yet, or correct or remove "profile" in the agent archetype definition "${profile.archetype}".`,
    );
  }

  if (fact.spelled !== undefined) {
    throw new WorkflowError(
      'WORKFLOW_NOT_CONFIGURED',
      `${where} differs in letter case from the file in the checkout, ${fact.spelled}; it would not be found on a case-sensitive filesystem. Write "profile" in the agent archetype definition "${profile.archetype}" exactly as the file is named.`,
    );
  }

  if (fact.sha256 === undefined) {
    throw new WorkflowError(
      'WORKFLOW_NOT_CONFIGURED',
      `The agent profile of the archetype "${profile.archetype}", ${profile.path}, is ${String(fact.bytes)} bytes, over the ${String(AGENT_CONTEXT_REFERENCE_BYTES_MAX)} bytes a context file may have. Shorten it, or point "profile" to a shorter file.`,
    );
  }

  return {
    archetype: profile.archetype,
    path: profile.path,
    bytes: fact.bytes,
    sha256: fact.sha256,
  };
}

async function resolveEntries(
  dependencies: Pick<WorkflowDependencies, 'references'>,
  source: AgentContextSource,
  task: ExecutionTask,
  entries: readonly TaskContextEntry[],
  budget: HashBudget,
): Promise<ContextEntryFact[]> {
  const { references } = dependencies;
  const { specId, taskId } = task;
  const facts: ContextEntryFact[] = [];
  for (const entry of entries) {
    switch (entry.kind) {
      case 'instructions':
        facts.push({ entry, found: {} });
        break;
      case 'task-document': {
        const registered = task.documents.some((document) => document.id === entry.id);
        const file = registered
          ? await source.documentFile(
              { kind: 'task', specId, taskId },
              entry.id,
              budget,
              entry.section,
            )
          : undefined;
        facts.push(registered ? found(entry, file) : { entry });
        break;
      }

      case 'specification-document': {
        const registered = await references.specificationDocument(specId, entry.id);
        const file = registered
          ? await source.documentFile(
              { kind: 'specification', specId },
              entry.id,
              budget,
              entry.section,
            )
          : undefined;
        facts.push(registered ? found(entry, file) : { entry });
        break;
      }

      case 'project-document': {
        if (!(await references.projectDocument(specId, entry.id))) {
          facts.push({ entry });
          break;
        }

        // Its file, when the documentation names it, is hashed into the digest like a path.
        const path = await references.projectDocumentPath?.(specId, entry.id);
        facts.push(
          found(
            entry,
            path ? await source.checkoutFile(specId, path, budget, entry.section) : undefined,
          ),
        );
        break;
      }

      case 'path': {
        // Repository references are validated for existence and path safety without hashing contents.
        const exists = await references.path(specId, entry.path);
        facts.push(exists ? found(entry, undefined) : { entry });
        break;
      }
    }
  }

  return facts;
}

/**
 * A reference whose document (or path) resolves. A section that the file does not have, or a
 * section of a document without a readable file, does not resolve (`sectionIssue`).
 */
function found(entry: TaskContextEntry, file: ContextFileFact | undefined): ContextEntryFact {
  const section =
    entry.kind === 'path' || entry.kind === 'instructions' ? undefined : entry.section;
  if (section !== undefined && (file === undefined || file.sectionIssue !== undefined)) {
    return { entry, sectionIssue: file?.sectionIssue ?? { reason: 'not-found', candidates: [] } };
  }

  return { entry, found: file ? { file } : {} };
}
