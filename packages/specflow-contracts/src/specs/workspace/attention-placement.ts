import { LAUNCH_BLOCKERS } from '../../workflow/projection';

/**
 * Where an attention item of the Specification workspace is shown (the Overview's Needs you, and
 * the lead item of a Specifications list row):
 *
 * - `needs-you`: it blocks every way forward for its subject until a person acts (agent and manual
 *   start alike), so it is its own Needs you row. The exceptions ({@link isNonBlockingAttentionCode})
 *   are a decision item (`decision-required`, `decision-unexecuted`, #328 S2), open notes
 *   (`notes-open`) and note files that do not read back (`notes-unreadable`), which block only the
 *   Specification's completion, and findings that repeat (`findings-repeat`, ADR 0040), which block
 *   nothing: the owner acts on them, but such a row sits beside the subject's workflow row and never
 *   hides the Next row, and a list row leads with a blocking item first;
 * - `next-row`: the step is ready and a Next row already offers its command (Run with agent, Start
 *   myself); a second row would duplicate it;
 * - `launch-dialog`: a configuration item that blocks only the agent launch; the agent start
 *   dialog explains or asks for it, and manual start is unaffected.
 */
export const ATTENTION_PLACEMENTS = ['needs-you', 'next-row', 'launch-dialog'] as const;
export type AttentionPlacement = (typeof ATTENTION_PLACEMENTS)[number];

/** The ready-step reasons a Next row resolves (`owner-action`, `human-step`). */
const NEXT_ROW_CODES: ReadonlySet<string> = new Set(['owner-action', 'human-step']);
/** The agent launch configuration reasons the start dialog resolves. */
const LAUNCH_DIALOG_CODES: ReadonlySet<string> = new Set(LAUNCH_BLOCKERS);

/** Needs you, but non-blocking: decision items (#328 S2), notes and findings that repeat (ADR 0040). */
const NON_BLOCKING_CODES: ReadonlySet<string> = new Set([
  'decision-required',
  'decision-unexecuted',
  'notes-open',
  'notes-unreadable',
  'findings-repeat',
]);

/** Whether an attention code stands beside the subject's workflow item and blocks no way forward. */
export function isNonBlockingAttentionCode(code: string | undefined): boolean {
  return code !== undefined && NON_BLOCKING_CODES.has(code);
}

/**
 * The one placement rule for workspace attention items, by their reason code. Every other code,
 * and an item without one, needs a person: an item is never hidden by default. Presentation only:
 * the attention items themselves are unchanged.
 */
export function attentionPlacementOf(item: { readonly code?: string }): AttentionPlacement {
  const { code } = item;
  if (code !== undefined && NEXT_ROW_CODES.has(code)) {
    return 'next-row';
  }

  return code !== undefined && LAUNCH_DIALOG_CODES.has(code) ? 'launch-dialog' : 'needs-you';
}
