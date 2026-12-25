import type { EventHandler } from '../../../events';
import type { SessionEvents } from '../../sessions';
import type { AutomationLoop } from '../loop';

/** The agent waits for the owner, which its automation says. */
export const onTurnAsks =
  (loop: () => AutomationLoop | undefined): EventHandler<SessionEvents['session.turn-asks']> =>
  () =>
    loop()?.lookAtAll();
