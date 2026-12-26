import { readFile } from 'node:fs/promises';
import { posix } from 'node:path';

import type { SpecFlowEngine } from '../../../application';
import { getProjectCatalogue } from '../../../definitions/process-catalogue';
import { sha256Hex } from '../../../hash';
import { resolveSpecification } from '../../../specs/discovery';
import { isBroughtFile } from '../../../specs/document-origin';
import { deriveDocumentTitle } from '../../../specs/documents/document-title';
import { readRegisteredDocumentSummaries } from '../../../specs/documents/summaries';
import { readTaskDocuments } from '../../../specs/documents/task-document-reader';
import { WorkflowError } from '../../errors';
import { isCheckoutRelative, regularFileInside } from '../../checkout-paths';
import { AGENT_CONTEXT_DOCUMENTS_MAX } from '../../limits';
import type { ContextDocument } from '../../operations/agent-step-context';
import { committedText, instructionsOf } from './committed-text';
import { checkoutSpelling, fileFact } from './file-fact';
import type { AgentContextSource } from './gather';
import { readJournal, readSettledJournal } from '../../../specs/durable';
import { AGENT_ATTEMPT_JOURNAL_KIND, type AgentAttemptJournal } from '../journal/model';
import type {
  PriorAttemptCommit,
  PriorInterruption,
  RefusedFindings,
} from '../../operations/prior-work';
import { attemptCommitOf, priorInterruptionOf, refusedFindingsOf } from './attempt-commits';
import { SPECIFICATION_ROOT } from '../../../specs/repository';
import { DEFINITIONS_RELATIVE_PATH } from '../../../specs/definitions';
import { readProjectGitPolicy } from '../../../version-control/worktrees/config';
import { AGENT_ARCHETYPE_KIND } from '../../definitions/model';

/** The production {@link AgentContextSource}: the Specification's checkout and the project catalogue. */
export function engineAgentContextSource(engine: SpecFlowEngine): AgentContextSource {
  async function located(specId: string) {
    const found = await resolveSpecification(engine, specId);
    if (found.status !== 'available') {
      throw new WorkflowError(
        'WORKFLOW_SUBJECT_NOT_FOUND',
        `The Specification "${specId}" is not available in a registered checkout (${found.status}).`,
      );
    }

    return found;
  }

  /**
   * The journal of an earlier attempt, for what prior work tells beyond the run; `undefined` when this
   * Project Home has none or cannot read it: an old local file never refuses a start or a read. A
   * finished attempt's journal is settled unless something of it still waits: look there first, so
   * most attempts cost one read.
   */
  async function earlierJournal(attemptId: string): Promise<AgentAttemptJournal | undefined> {
    try {
      return (
        (await readSettledJournal(engine.context, AGENT_ATTEMPT_JOURNAL_KIND, attemptId)) ??
        (await readJournal(engine.context, AGENT_ATTEMPT_JOURNAL_KIND, attemptId))
      );
    } catch {
      return undefined;
    }
  }

  /** The workspace-relative folder of the Specification (the registered paths are below it). */
  async function specificationFolder(specId: string) {
    const found = await located(specId);

    return {
      workspaceRoot: found.workspaceRoot,
      folder: posix.join(
        SPECIFICATION_ROOT,
        found.specification.location,
        found.specification.slug,
      ),
      archetype: found.specification.archetype.id,
      documentCount: found.specification.documents.filter((document) => !isBroughtFile(document))
        .length,
    };
  }

  async function specificationDocuments(specId: string): Promise<readonly ContextDocument[]> {
    const { folder, documentCount } = await specificationFolder(specId);
    if (documentCount > AGENT_CONTEXT_DOCUMENTS_MAX) {
      throw new WorkflowError(
        'WORKFLOW_INPUT_INVALID',
        `The agent context is over its budget: ${String(documentCount)} registered documents (at most ${String(AGENT_CONTEXT_DOCUMENTS_MAX)} documents).`,
      );
    }

    return (await readRegisteredDocumentSummaries(engine, specId)).map(
      (summary): ContextDocument => ({
        id: summary.id,
        type: summary.type,
        title: summary.title,
        path: posix.join(folder, summary.path),
        revision: summary.revision,
        templateOnly: summary.contentState === 'baseline',
      }),
    );
  }

  async function taskDocuments(
    specId: string,
    taskId: string,
  ): Promise<readonly ContextDocument[]> {
    const { folder } = await specificationFolder(specId);
    const taskFolder = posix.join(folder, 'tasks', taskId);
    const listing = await readTaskDocuments(engine, specId, taskId);

    return listing.documents.flatMap((document): ContextDocument[] =>
      document.classification === 'registered' &&
      !document.brought &&
      document.file &&
      document.type !== undefined
        ? [
            {
              id: document.id,
              type: document.type,
              title: deriveDocumentTitle(document.path, undefined),
              path: posix.join(taskFolder, document.path),
              revision: document.file.revision,
              templateOnly: document.contentState === 'baseline',
            },
          ]
        : [],
    );
  }

  /** {@link committedText} in a checkout of the project; nothing is confirmed with Git off. */
  async function committedIn(root: () => string | Promise<string>, path: string) {
    try {
      const { policy } = await readProjectGitPolicy(engine.context);

      return policy.enabled ? await committedText(await root(), path) : undefined;
    } catch {
      return undefined;
    }
  }

  return {
    async documents(subject) {
      const ofSpecification = await specificationDocuments(subject.specId);

      return subject.kind === 'specification'
        ? ofSpecification
        : [...ofSpecification, ...(await taskDocuments(subject.specId, subject.taskId))];
    },
    async catalogue(specId) {
      const { archetype: archetypeId } = await specificationFolder(specId);
      const { catalogue } = await getProjectCatalogue(engine);
      const archetype = catalogue.findArchetype(archetypeId);

      return {
        documentTypes: catalogue.documentTypes.map((type) => ({
          id: type.id,
          title: type.title,
          useWhen: type.useWhen,
          instructions: type.instructions,
          ...(type.defaultFilename !== undefined ? { defaultFilename: type.defaultFilename } : {}),
        })),
        ...(archetype
          ? {
              archetype: {
                id: archetype.id,
                requirements: archetype.requirements.map(({ documentType, minCount }) => ({
                  documentType,
                  minCount,
                })),
                templates: archetype.templates.map((template) => ({
                  id: template.id,
                  documentType: template.documentType,
                  filename: template.filename,
                  ...(template.title !== undefined ? { title: template.title } : {}),
                  include: template.include,
                  ...(template.instructions !== undefined
                    ? { instructions: template.instructions }
                    : {}),
                })),
              },
            }
          : {}),
      };
    },
    async documentFile(scope, documentId, budget, section) {
      const { workspaceRoot } = await specificationFolder(scope.specId);
      const document = (
        scope.kind === 'task'
          ? await taskDocuments(scope.specId, scope.taskId)
          : await specificationDocuments(scope.specId)
      ).find((candidate) => candidate.id === documentId);

      return document ? fileFact(workspaceRoot, document.path, budget, section) : undefined;
    },
    async attemptCommits(specId, attemptIds) {
      const { folder } = await specificationFolder(specId);
      const commits = new Map<string, PriorAttemptCommit>();
      for (const attemptId of attemptIds) {
        const journal = await earlierJournal(attemptId);
        commits.set(attemptId, journal ? attemptCommitOf(journal, folder) : { state: 'unknown' });
      }

      return commits;
    },
    async interruptions(_specId, attemptIds) {
      const found = new Map<string, PriorInterruption>();
      for (const attemptId of attemptIds) {
        const journal = await earlierJournal(attemptId);
        const interruption = journal ? priorInterruptionOf(journal) : undefined;
        if (interruption) {
          found.set(attemptId, interruption);
        }
      }

      return found;
    },
    async refusedFindings(_specId, attemptIds) {
      const found = new Map<string, RefusedFindings>();
      for (const attemptId of attemptIds) {
        const journal = await earlierJournal(attemptId);
        const refused = journal ? refusedFindingsOf(journal) : undefined;
        if (refused) {
          found.set(attemptId, refused);
        }
      }

      return found;
    },
    async singleFile(specId, path, budget) {
      const { workspaceRoot } = await specificationFolder(specId);
      const fact = await fileFact(workspaceRoot, path, budget);
      if (!fact) {
        return undefined;
      }

      const spelled = await checkoutSpelling(workspaceRoot, path);

      return spelled === path ? fact : { ...fact, spelled };
    },
    async singleFileText(specId, path, sha256) {
      const { workspaceRoot } = await specificationFolder(specId);
      const file = await regularFileInside(workspaceRoot, path);
      const bytes = file && (await readFile(file.absolute));

      return bytes && sha256Hex(bytes) === sha256 ? bytes.toString('utf8') : undefined;
    },
    committedText: (specId, path) =>
      committedIn(async () => (await located(specId)).workspaceRoot, path),
    async committedInstructions(archetypeId) {
      return instructionsOf(
        await committedIn(
          () => engine.context.project.homeRoot,
          `${DEFINITIONS_RELATIVE_PATH}/${AGENT_ARCHETYPE_KIND}/${archetypeId}.yaml`,
        ),
      );
    },
    async checkoutFile(specId, path, budget, section) {
      if (!isCheckoutRelative(path)) {
        return undefined;
      }

      const { workspaceRoot } = await specificationFolder(specId);

      return fileFact(workspaceRoot, path, budget, section);
    },
  };
}
