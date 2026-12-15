import type { DocumentRelation } from '@nevo/specflow-contracts/workflow';
import { documentRelations } from '../../documents';
import { useSpecificationActions } from '../read-model';
import { useTaskActions } from './useTaskAuthoring';

/**
 * How a workflow uses each of the Task's documents now: the Task's own run (its projection) first,
 * then the Specification's run, whose producing step may require each draft Task's task.md
 * ("needed for Break the solution down"). The Specification's projection is read only while
 * `withSpecification` (a document of the Task still holds its initial content: only then can a
 * drafts gate name it).
 */
export function useTaskDocumentRelations(
  specId: string,
  taskId: string,
  withSpecification: boolean,
): (documentId: string) => DocumentRelation | undefined {
  const scope = { kind: 'task', specId, taskId } as const;
  const own = documentRelations(useTaskActions(specId, taskId).data?.documentRelations, scope);
  const specification = documentRelations(
    useSpecificationActions(specId, withSpecification).data?.documentRelations,
    scope,
  );

  return (documentId) =>
    own.get(documentId) ?? (withSpecification ? specification.get(documentId) : undefined);
}
