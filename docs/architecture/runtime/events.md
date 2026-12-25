---
id: architecture.runtime.events
type: architecture
title: Events between Runtime features
status: current
scope: specflow
areas: [runtime]
read_when:
  - letting one Runtime feature react to what happened in another
  - adding an event, a handler of one, or a notification
summary: >-
  How a Runtime feature says what happened and others react to it inside the process, what an event
  promises, and how to add an event and a handler.
related:
  - architecture.runtime.ownership-and-lifecycle
  - architecture.runtime.automation
  - architecture.ai.session-storage-and-lifecycle
---

# Events between Runtime features

A feature says what happened, and other features react without the first one knowing them. The core is
`packages/specflow-runtime/src/events`: `createEventBus` keeps typed subscriptions inside the process. The
composition root (`src/server/app.ts`) makes the one bus and gives a feature only its side of it:
`EventPublisher` to emit, `EventSubscriptions` to react.

## What an event promises

- **It says that something happened; the stored state stays the truth.** Nothing is stored or sent again. A
  handler reads the state before it decides, so an event that is late, repeated or lost breaks nothing.
  What must not be missed also needs another way to be found, such as the timer of automation.
- **The emitter does not wait and does not fail.** `emit` returns before any handler runs. A handler that
  throws or rejects is logged with its name and the event, and no other handler notices.
- **The order is clear.** Events are handed over in the order they were emitted, each to its handlers in the
  order they subscribed. Nobody waits for the asynchronous rest of a handler: one that needs its events one
  after another arranges that itself.
- **A handler does not run inside the operation that emitted.** Scopes of that operation, such as its longer
  wait for the project control lock, do not reach it.
- **It ends with the Runtime.** A feature leaves in `preClose` when its reaction could start something. The
  bus closes after the features, and what was not handed over by then is dropped.

## Events

Sessions own these (`features/sessions/events.ts`). Each has `sessionId` and `turnId`, and `specId`, `taskId`
and `attemptId` when the Turn is bound to them and Sessions know it. A Turn of an earlier Runtime has at most
its Specification. No event has a text of the conversation.

| Event                  | When                                                                                                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `session.turn-started` | The Turn was admitted and runs                                                                                                                                                                                |
| `session.turn-asks`    | Its agent asks a question or for a permission; once per question                                                                                                                                              |
| `session.turn-ended`   | Its claim is settled and its Session takes the next Turn, or its `outcome` is `unknown`: not proven yet, or not readable just then. A second one follows only when an unproven outcome is settled, by anybody |

[Automation](automation.md#a-look) handles all three.

## Adding an event

1. Add the type and its payload to the map of the feature that owns the fact, such as `SessionEvents`. Name it
   `<feature>.<what happened>`. Give it ids and how it ended, never contents.
2. Emit it after the state it is about is stored, once per change, at the one place that makes the change.
3. For the first event of a feature, export its map from the feature's `index.ts`, add it to the type of the
   bus in the composition root (`createEventBus<SessionEvents & OtherEvents>`) and pass the bus to the feature.
4. Test that each change emits exactly one event.

The next emitters are the features that change something over HTTP: automation still learns of a successful
change by a hook on every response, which stays until they emit events. Its timer is not replaced by events. It
finds changes from outside this process, such as by the CLI or Git in a terminal, which cannot emit here.

## Adding a handler

1. Write it in the folder of the feature that reacts, one file per event, such as
   `features/automation/handlers/turn-ended.ts`.
2. Subscribe with `events.on(type, name, handler)` when the feature registers. The name is for the log and is
   used once per event.
3. Read the state again in the handler, and do nothing when the feature is off.
4. Call the function `on` returned in `preClose` when the reaction must not come during shutdown.
