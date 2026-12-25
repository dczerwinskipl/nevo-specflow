import type { EventHandler } from '../../../events';
import type { SessionEvents } from '../../sessions';
import type { AutomationLoop } from '../loop';

/** An agent works now, perhaps one started by hand. The places are shared, so it may hold any Specification. */
export const onTurnStarted =
  (loop: () => AutomationLoop | undefined): EventHandler<SessionEvents['session.turn-started']> =>
  () =>
    loop()?.lookAtAll();
