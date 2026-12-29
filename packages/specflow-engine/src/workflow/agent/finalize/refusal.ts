import { WorkflowError as CoreWorkflowError } from '@nevo/workflow';

import { DocumentError } from '../../../specs/document-rules/errors';
import { SpecificationError } from '../../../specs/model';
import { AttributionRefusalError } from '../boundary';
import type { AgentRefusal } from '../journal/model';

/**
 * What passes by itself: another operation holds the Specification, or its source is unavailable for
 * a moment.
 */
export const PASSING_REFUSALS: ReadonlySet<string> = new Set([
  'WORKFLOW_SPECIFICATION_BUSY',
  'SPEC_BUSY',
  'SPEC_SOURCE_UNAVAILABLE',
]);

/**
 * Errors that are no verdict on the request: corrupt state, and what passes by itself. They leave the
 * claim held and the proposal pending, so the same finalize, run again, judges it then.
 */
const NOT_REFUSALS: ReadonlySet<string> = new Set(['WORKFLOW_STATE_CORRUPT', ...PASSING_REFUSALS]);

/**
 * Why a re-validation refused, when the error is a refusal of the request (the proposal or return is
 * no longer valid, or its publication was refused); anything else (a fault, corrupt state) is not a
 * refusal and leaves the claim held for recovery.
 */
/** The refusal an owner's or agent's step change is recorded with; `undefined`: a defect. */
export function agentRefusalOf(error: unknown): AgentRefusal | undefined {
  const refused =
    (error instanceof CoreWorkflowError && !NOT_REFUSALS.has(error.code as string)) ||
    (error instanceof DocumentError && !NOT_REFUSALS.has(error.code)) ||
    error instanceof SpecificationError;

  return refused
    ? {
        code: (error as Error & { code: string }).code.slice(0, 100),
        message: refusalMessage(error),
        ...(error instanceof AttributionRefusalError ? { attribution: error.attribution } : {}),
      }
    : undefined;
}

function refusalMessage(error: unknown): string {
  const message = error instanceof Error && error.message ? error.message : 'Refused.';

  return message.slice(0, 4000);
}
