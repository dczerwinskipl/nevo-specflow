import { CircleArrowRight, CircleMinus } from 'lucide-react';
import type { IconGlyph } from '@nevo/ui';

/**
 * How a hand-off reads: `done` (the step finished as expected), `blocking` (a review requested
 * changes, a return, an agent's error: what the next attempt must act on, in the attention tone) or
 * `waiting` (the agent's result waits for the owner, in the info tone) or `answered` (the owner
 * answered it and the answer waits to be applied: nobody has to act, so neutral). Now's Last hand-off
 * uses these four.
 */
export type HandoffTone = 'done' | 'blocking' | 'waiting' | 'answered';

/**
 * The marks of an attempt's hand-off record in the Session conversation: the tones above, plus
 * `ended` (the attempt ended without a result) and `continues` (the attempt did not end: it goes on
 * in another Session). The step notice above the Composer adds `stopped`: the attempt is open and
 * its agent stopped, waiting for the owner to resume it.
 */
export type HandoffMark = HandoffTone | 'ended' | 'continues' | 'stopped';

export const HANDOFF_MARKS: Record<
  HandoffMark,
  { readonly name: IconGlyph; readonly className: string }
> = {
  done: { name: 'circle-check', className: 'text-status-success' },
  blocking: { name: 'circle-alert', className: 'text-status-attention' },
  waiting: { name: 'clock', className: 'text-status-info' },
  answered: { name: 'clock', className: 'text-content-secondary' },
  // Ended without a result: a quiet minus, never an empty radio-like circle.
  ended: { name: CircleMinus, className: 'text-content-muted' },
  // Not over: the work moves on elsewhere, said in the info tone, never as ended.
  continues: { name: CircleArrowRight, className: 'text-status-info' },
  // The Now block's mark for the same stopped attempt, so both places read alike.
  stopped: { name: 'circle-pause', className: 'text-status-attention' },
};
