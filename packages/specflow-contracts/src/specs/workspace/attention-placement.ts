import { LAUNCH_BLOCKERS } from '../../workflow/projection';

/**
 * Where an attention item of the Specification workspace is shown (the Overview's Needs you, and
 * the lead item of a Specifications list row):
 *
 * - `needs-you`: it blocks every way forward for its subject until a person acts (agent and manual
 *   start alike), so it is its own Needs you row. The exception is a decision item
 *   (`decision-required`, `decision-unexecuted`, #328 S2, {@link isDecisionAttentionCode}): the owner
 *   acts on it, but it blocks only the Specification's completion, so its row sits beside the
 *   subject's workflow row and never hides the Next row, and a list row leads with a blocking item
 *   first;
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

/** The decision items of a Specification (#328 S2): Needs you, but non-blocking. */
const DECISION_CODES: ReadonlySet<string> = new Set(['decision-required', 'decision-unexecuted']);

/** Whether an attention code is a Specification's decision item (#328 S2). */
export function isDecisionAttentionCode(code: string | undefined): boolean {
  return code !== undefined && DECISION_CODES.has(code);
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
