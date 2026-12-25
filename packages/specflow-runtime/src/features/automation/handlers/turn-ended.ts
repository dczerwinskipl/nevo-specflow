import type { EventHandler } from '../../../events';
import type { SessionEvents } from '../../sessions';
import type { AutomationLoop } from '../loop';

/**
 * What comes after a Turn. The state is read again, whatever the event says of the outcome; a look then
 * starts the next step or says why nothing starts.
 *
 * The Specification of the Turn goes first, so its next step gets the place the agent left. The others
 * are looked at after it, because one of them may wait for that place or that checkout.
 */
export const onTurnEnded =
  (loop: () => AutomationLoop | undefined): EventHandler<SessionEvents['session.turn-ended']> =>
  async ({ specId }) => {
    const automation = loop();
    if (specId !== undefined) {
      await automation?.look(specId);
    }

    await automation?.lookAtAll({ except: specId });
  };
