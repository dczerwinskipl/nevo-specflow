import type { EventSubscriptions } from '../../../events';
import type { SessionEvents } from '../../sessions';
import type { AutomationLoop } from '../loop';
import { onTurnAsks } from './turn-asks';
import { onTurnEnded } from './turn-ended';
import { onTurnStarted } from './turn-started';

/**
 * Subscribes automation to what Sessions say. `loop` is there once automation runs in this Runtime;
 * before that an event does nothing. Returns the way out.
 */
export function handleSessionEvents(
  events: EventSubscriptions<SessionEvents>,
  loop: () => AutomationLoop | undefined,
): () => void {
  const subscriptions = [
    events.on('session.turn-started', 'automation', onTurnStarted(loop)),
    events.on('session.turn-asks', 'automation', onTurnAsks(loop)),
    events.on('session.turn-ended', 'automation', onTurnEnded(loop)),
  ];

  return () => {
    for (const unsubscribe of subscriptions) {
      unsubscribe();
    }
  };
}
