import { AsyncLocalStorage } from 'node:async_hooks';

export type EventHandler<Event> = (event: Event) => void | Promise<void>;

/** What a feature that says what happened gets. */
export interface EventPublisher<Events extends object> {
  /** Returns before any handler runs, and never throws because of one. */
  emit<Type extends keyof Events & string>(type: Type, event: Events[Type]): void;
}

/** What a feature that reacts gets. */
export interface EventSubscriptions<Events extends object> {
  /** `name` says in the log which handler failed; one event has each name once. Returns the way out. */
  on<Type extends keyof Events & string>(
    type: Type,
    name: string,
    handler: EventHandler<Events[Type]>,
  ): () => void;
}

export interface EventBus<Events extends object>
  extends EventPublisher<Events>, EventSubscriptions<Events> {
  /** Ends every subscription; what was emitted and not handed over yet is dropped. */
  close(): void;
}

export interface EventFailure {
  readonly type: string;
  readonly handler: string;
  readonly error: unknown;
}

/**
 * Events inside this process, typed by a map from their type to what they say. Events are handed over in
 * the order they were emitted, each to its handlers in the order they subscribed. A handler that goes on
 * asynchronously is not waited for, neither by the next handler nor by the next event.
 *
 * Nothing is stored or repeated: an event says that something happened, and the state it is about stays
 * the truth, so a handler reads that again and a lost event breaks nothing.
 */
export function createEventBus<Events extends object>(options: {
  readonly onFailure: (failure: EventFailure) => void;
}): EventBus<Events> {
  const subscriptions = new Map<string, Map<string, EventHandler<never>>>();
  let closed = false;

  async function deliver(
    type: string,
    name: string,
    handler: EventHandler<never>,
    event: never,
  ): Promise<void> {
    try {
      await handler(event);
    } catch (error) {
      options.onFailure({ type, handler: name, error });
    }
  }

  return {
    emit(type, event) {
      if (closed) {
        return;
      }

      queueMicrotask(() => {
        // A copy: a handler may subscribe or leave while it runs.
        for (const [name, handler] of [...(subscriptions.get(type) ?? [])]) {
          if (subscriptions.get(type)?.get(name) === handler) {
            void deliver(type, name, handler, event as never);
          }
        }
      });
    },
    on(type, name, handler) {
      const handlers = subscriptions.get(type) ?? new Map<string, EventHandler<never>>();
      if (handlers.has(name)) {
        throw new Error(`"${name}" already handles the event "${type}".`);
      }

      // The scopes of the operation that emits (a lock wait, a proof of the Engine) end with it.
      const bound = AsyncLocalStorage.bind(handler) as EventHandler<never>;
      if (!closed) {
        handlers.set(name, bound);
        subscriptions.set(type, handlers);
      }

      return () => {
        if (handlers.get(name) === bound) {
          handlers.delete(name);
        }
      };
    },
    close() {
      closed = true;
      subscriptions.clear();
    },
  };
}
