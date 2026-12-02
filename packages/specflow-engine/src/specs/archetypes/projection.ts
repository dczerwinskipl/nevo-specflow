import type { ArchetypeCatalogue, ArchetypeFirstStep } from '@nevo/specflow-contracts/documents';

import {
  resolveSpecificationExecution,
  type ExecutionCatalogue,
} from '../../workflow/definitions/catalogue';
import type { ProjectCatalogue } from '../definitions/project-catalogue';

/**
 * The first step of the archetype's bound workflow; absent without a valid binding. `agent` is true
 * for a work step whose executors include `agent`.
 */
function firstStepFact(
  execution: ExecutionCatalogue | undefined,
  archetypeId: string,
): { firstStep: ArchetypeFirstStep } | Record<string, never> {
  const firstStep = firstStepOf(execution, archetypeId);

  return firstStep ? { firstStep } : {};
}

function firstStepOf(
  execution: ExecutionCatalogue | undefined,
  archetypeId: string,
): ArchetypeFirstStep | undefined {
  if (!execution) {
    return undefined;
  }
  const resolved = resolveSpecificationExecution(execution, archetypeId);
  if (resolved.kind !== 'resolved') {
    return undefined;
  }
  const { workflow } = resolved;
  const step = workflow.steps.find((item) => item.id === workflow.entryStep);
  if (!step) {
    return undefined;
  }

  return {
    id: step.id,
    title: step.title,
    agent: step.kind === 'work' && step.executors.includes('agent'),
  };
}

/**
 * The catalogue in its public (contract) shape: the resolved definitions plus `revision`. A template
 * `title` defaults to the title of its document type, and the catalogue `documents[].id` is the
 * template id. No default archetype is named (the client chooses) and `workflow` is demo-only.
 * `problems` is reported only when the caller passes the problems of the project catalogue.
 */
export function toArchetypeCatalogue(
  source: Pick<ProjectCatalogue, 'catalogue'> &
    Partial<Pick<ProjectCatalogue, 'problems' | 'problemsTruncated' | 'execution'>> & {
      readonly unstableRead?: boolean;
    },
): ArchetypeCatalogue {
  const { catalogue } = source;
  const titleOfType = (id: string): string => catalogue.findDocumentType(id)?.title ?? id;

  return {
    revision: catalogue.revision,
    ...(source.problems !== undefined && source.problems.length > 0
      ? { problems: [...source.problems], problemsTruncated: source.problemsTruncated === true }
      : {}),
    ...(source.unstableRead === true ? { unstableRead: true } : {}),
    documentTypes: catalogue.documentTypes.map((type) => ({
      id: type.id,
      title: type.title,
      description: type.description,
      useWhen: type.useWhen,
      instructions: type.instructions,
      ...(type.defaultFilename !== undefined ? { defaultFilename: type.defaultFilename } : {}),
      ...(type.icon !== undefined ? { icon: type.icon } : {}),
    })),
    archetypes: catalogue.archetypes.map((archetype) => ({
      id: archetype.id,
      version: archetype.version,
      title: archetype.title,
      description: archetype.description,
      useWhen: archetype.useWhen,
      ...(archetype.instructions !== undefined ? { instructions: archetype.instructions } : {}),
      requirements: archetype.requirements.map((item) => ({
        documentType: item.documentType,
        minCount: item.minCount,
      })),
      documents: archetype.templates.map((template) => ({
        id: template.id,
        type: template.documentType,
        title: template.title ?? titleOfType(template.documentType),
        filename: template.filename,
        include: template.include,
        ...(template.include === 'optional' && template.preselected !== undefined
          ? { preselected: template.preselected }
          : {}),
        ...(template.instructions !== undefined ? { instructions: template.instructions } : {}),
        content: template.content,
      })),
      ...firstStepFact(source.execution, archetype.id),
    })),
  };
}
