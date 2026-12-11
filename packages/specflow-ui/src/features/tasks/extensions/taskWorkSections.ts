import type { ComponentType } from 'react';
import { defineUiExtensionPoint, type UiContribution } from '../../../app/ui-modules/contracts';
import type { SpecificationWorkspaceData } from '../../specs/read-model';

/** What a Task screen section knows: the Task, and the Specification's workspace read it holds. */
export interface TaskWorkSectionContext {
  readonly specId: string;
  readonly taskId: string;
  readonly workspace: SpecificationWorkspaceData | undefined;
}

/**
 * A section another feature adds to the Task screen's Secondary, after Context and before the
 * Repository (spec §5.5: the Task's agent notes). It renders as a supporting section of the Task
 * (`SupportSection`: its own band, collapsible in one column like Documents and Context) or
 * nothing, and then leaves no band.
 * A feature that depends on the Task screen's own parts contributes here instead of being imported
 * by it, so the features form no import cycle.
 */
export interface TaskWorkSectionContribution extends UiContribution {
  readonly Component: ComponentType<TaskWorkSectionContext>;
}

export const taskWorkSections =
  defineUiExtensionPoint<TaskWorkSectionContribution>('task.work.sections');
