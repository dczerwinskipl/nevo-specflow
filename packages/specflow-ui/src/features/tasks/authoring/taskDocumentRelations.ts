import type { DocumentRelation } from '@nevo/specflow-contracts/workflow';
import { documentRelations } from '../../documents';
import { useSpecificationActions } from '../read-model';
import { useTaskActions } from './useTaskAuthoring';

/** How a workflow uses one of the Task's documents now, and whether its step is on screen. */
export interface TaskDocumentRelation {
  readonly relation: DocumentRelation;
  /**
   * The step is the Task's own, shown beside the documents in its Now ("this step"); a gate of the
   * Specification's step (the breakdown's drafts gate on this Task's task.md) names its step.
   */
  readonly stepOnScreen: boolean;
}

/**
 * The relations of the Task's documents from both workflows that read them: the Task's own run
 * (its projection) first, then the Specification's run, whose producing step may require each draft
 * Task's task.md ("needed to finish Break the solution down"). The Specification's projection is
 * read only while `withSpecification` (a document of the Task still holds its initial content: only
 * then can a drafts gate name it).
 */
export function useTaskDocumentRelations(
  specId: string,
  taskId: string,
  withSpecification: boolean,
): (documentId: string) => TaskDocumentRelation | undefined {
  const scope = { kind: 'task', specId, taskId } as const;
  const own = documentRelations(useTaskActions(specId, taskId).data?.documentRelations, scope);
  const specification = documentRelations(
    useSpecificationActions(specId, withSpecification).data?.documentRelations,
    scope,
  );

  return (documentId) => {
    const relation = own.get(documentId);
    if (relation) {
      return { relation, stepOnScreen: true };
    }

    const fromSpecification = withSpecification ? specification.get(documentId) : undefined;

    return fromSpecification ? { relation: fromSpecification, stepOnScreen: false } : undefined;
  };
}
