import type { ComponentType } from 'react';
import { defineUiExtensionPoint, type UiContribution } from '../../../app/ui-modules/contracts';
import type { SpecificationWorkspaceData } from '../read-model/model';
import type { WorkspaceRuntime } from '../workspace/WorkspaceContext';

/** Host-specific context. This aggregate Workspace adapter is transitional, not a plugin API. */
export interface SpecificationWorkSectionContext {
  readonly specId: string;
  readonly data: SpecificationWorkspaceData;
  readonly actions: WorkspaceRuntime;
  /**
   * The preparation block shows in Now's place (no workflow, no Tasks, no Session) and owns the
   * start of a Session there: a section does not offer the same start again.
   */
  readonly preparationShown?: boolean;
}

/**
 * Where a section sits on Specification Overview (Overview redesign, 2026-12-11):
 * - Main, under the identity and NOW:
 *   - `resume`: the Sessions, the way back into work;
 *   - `main`: the work itself (Tasks);
 * - Secondary:
 *   - `related`: related material (Documents, Documentation);
 *   - `context`: what was observed while working (Agent notes);
 *   - `status`: the checkout's state (the Repository block); it may render nothing (Git off) and
 *     then leaves no band;
 *   - `details`: technical metadata (workflow, revision, key).
 *
 * One column reads NOW, `resume`, `main`, then `related`, `context`, `status`, `details`. Two
 * columns put NOW, `resume` and `main` in Main and the others in Secondary, in that order. Inside a
 * slot, sections follow the modules' registration order.
 */
export interface SpecificationWorkSectionContribution extends UiContribution {
  readonly slot: 'status' | 'resume' | 'context' | 'main' | 'related' | 'details';
  readonly isVisible?: (context: SpecificationWorkSectionContext) => boolean;
  readonly Component: ComponentType<SpecificationWorkSectionContext>;
}

export type SpecificationWorkSlot = SpecificationWorkSectionContribution['slot'];

export const specificationWorkSections =
  defineUiExtensionPoint<SpecificationWorkSectionContribution>('specification.work.sections');
