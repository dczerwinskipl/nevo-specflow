---
id: product.specflow.ui.specification-sessions
type: product
title: Specification Sessions list
status: current
scope: specflow
areas: [ui, ai]
tags: [sessions, session-list, paging, archive, associations, continue-session]
read_when:
  - changing the Sessions list of a Specification at /specs/:specId/sessions
  - changing its rows, Current/Archive collections, Show more paging, states or freshness
  - changing a Session row shared with Continue session (provider mark, agent fact, status)
summary: >
  The implemented Sessions list of one Specification: rows of its associated Sessions from the
  paged Session list read, the shared Session row (provider mark, kind, agent, age, effective
  readiness status), Current/Archive collections, explicit Show more paging that tolerates short and
  empty pages, states, New session gating and refresh-on-action freshness.
related:
  - product.specflow.ui.full-session
  - product.specflow.ui.specification-overview
  - product.specflow.ui.ai-session-ux
  - product.specflow.ui.interaction-model
  - reference.api.sessions
  - reference.api.specification-workspace
---

# Specification Sessions list

`/specs/:specId/sessions` (page title **Sessions**, inside the Specification) lists every Session
associated with the Specification. It reads `GET /api/sessions?specId=`
([Sessions API, Session list](../../../reference/api/sessions.md#session-list)); the workspace read
only gates **New session**. The workspace Sessions section is the source of the navigator preview and
Continue session only; this screen never renders its rows. Standalone Sessions are listed nowhere in
the UI. Why the screen looks this way, and the alternatives rejected, are in the
[Session association UX decision record](../../../ideas/specflow-ui/session-association-ux/README.md).

## Toolbar

**New session** sits in the page header (`WorkspaceHeader`), opening `/specs/:specId/sessions/new`,
while the row above the list holds the collection control (**Current** / **Archive**). On mobile, the
body's `<h1>` page title is kept visually hidden (`sr-only md:not-sr-only`) to avoid repeating the
header's title while preserving keyboard focus restoration. **New session** shows once the workspace
read is there and its `actions.startSession` is available or has reason `no_provider`; it is omitted
otherwise ([Full Session, Starting a Session](full-session.md#starting-a-session)).

**Task filter.** From a Task screen's **All sessions** the list is filtered to that Task
(`taskId=<id>` in the URL, sent as the read's `taskId`): a removable chip "Task: ‹title›" (the
Task's title from the workspace read, its id until then) sits above the rows; its clear button
("Show all sessions") lists every Session again and replaces the history entry. Switching the
collection keeps the filter; **New session** from a filtered list creates the Session with that
Task. An empty filtered list says "No sessions for this task yet".

## Rows

One `OperationalRow` per Session in an `InformationList`, most recent activity first: the list read
with `order=activity` (`lastActivityAt`, ties newest created first). Activity is a Turn (start,
settle, failure, Stop), a conversation entry, a question or permission and a tool work item; a
rename, archive, unarchive or telemetry does not move a Session, so an unarchived Session returns to
its place. The title opens `/sessions/:sessionId`. Rows show no ids; mode, effort and cost are not shown
(cost is per-Session telemetry no row fetches; mode and effort stay in the Session's Context).

| Slot    | Content                                                                                                                                                                                                                                                                    |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| leading | The provider mark (`SessionProviderIcon`, Codex, Claude, Antigravity; any other provider gets the `chat` glyph). Decorative, so every row has a mark                                                                                                                       |
| primary | The Session title, else **Untitled session** (also used by the navigator preview and Continue session); two lines at most                                                                                                                                                  |
| facts   | In this order, each omitted when absent: what it works on (**Task**, **Specification**, **Ad hoc**; **3 tasks** for a Session of several Tasks, read as **Associated with 3 tasks**); the agent fact; relative last activity (`lastActivityAt`, the order the rows follow) |
| status  | The Session status below; nothing for a ready Session. No archived label under **Archive**                                                                                                                                                                                 |

- **Agent step Sessions.** A Session the Runtime reports with `agentStep` (an agent step
  execution) is named by its step, with the Task's title for a Task's step ("Review the
  breakdown", "Implementation · Token exchange"), and its facts read "Task · Opus 5.5 · 10 hours
  ago" (owner visual review, 2026-12-11: no attempt and no Task count). A title the owner gave
  the Session wins; the Runtime's own "<step> · attempt <n>" and the old "Agent step execution" are
  not the owner's. The Overview's Sessions, this list and the Session's header use the same title.
- **Agent fact.** Visible text: the model title, else the raw model id, else the provider title,
  else the provider id, capped at 16 rem with an ellipsis. Assistive technology reads **{provider},
  model {model}** (the provider alone without a model), so the provider shown only by the decorative
  mark is announced. Titles come from the Runtime (`providerTitle`, `modelTitle`); the UI never
  joins rows with `GET /api/session-providers`, so a viewer without the Create capability still sees
  them.
- **Inline facts.** The facts flow as one `·`-separated line, what the Session works on first; an
  absent fact takes no space. A row at least 40 rem wide keeps the title on
  one line (ellipsis) and puts the status after the facts as the last inline item; a narrower row
  wraps the title and facts and puts the status on its own line. A line breaks between facts, never
  inside the age, and never starts with a separator.
- **Mark placement.** The mark is centred on the row, against the title and the facts line
  (`InformationList.Leading align="center"`; owner, 2026-11-26), the same in the Overview's
  Sessions section and the Overview's attention rows. It does not capture clicks, so a click on it
  opens the Session like the rest of the row.

### Status: effective Session readiness only

The row status comes from the row's effective `readiness` alone (the single-Session read's provider
projection, applied by the list read). `activeTurn.state` adds no row state and Engine attempt facts
never colour a row ([AI session UX](ai-session-ux.md#session-status-ownership-accepted-2026-11-08)).

| `readiness`              | Status                                                                               | Tone and icon                    |
| ------------------------ | ------------------------------------------------------------------------------------ | -------------------------------- |
| `ready`                  | none                                                                                 | none                             |
| `busy`                   | **Active**                                                                           | info, spinning `loader` icon     |
| `requiresAttention`      | **Requires attention**                                                               | attention, `triangle-alert` icon |
| `authenticationRequired` | **{provider}: sign-in required**                                                     | muted, no icon                   |
| `unavailable`            | **SpecFlow has not confirmed that {provider} can run it; open the session to check** | muted, no icon                   |

A sign-in is provider-wide and resolved in the provider's CLI, so it names the provider and stays
muted. Status is always text; colour and icon only repeat it.

### The same row elsewhere

- The **Sessions** section of the [Specification Overview](specification-overview.md#sections-and-order)
  renders the same row (mark, Task or Specification, agent, age, status) from the workspace
  Sessions section's row fields: the newest four by last activity, **All sessions** and **New session** in its header.
- The **Sessions** section of the [Task screen](workflow-execution.md#full-task-specsspecidtaskstaskid)
  renders this list's row from the list read filtered to the Task (`taskId`, `order=activity`, ten
  rows). The Task is implied there: no kind fact for a Session of just this Task (the agent, then the
  age, as in every list), while one linked to several Tasks still says **3 tasks** (read as
  **Associated with 3 tasks**), and an agent step Session is named by its step
  and attempt ("Implementation · attempt 2") unless the owner gave it a title. **All sessions** only when the read has
  more, opening this list with the Task filter; **New session** creates the Session with the Task
  (`taskIds`), and the start form says so before Start ("The session is created for the task
  ‹title›").
- The **navigator preview** keeps its own row: an active/attention marker, only active and attention
  Sessions, no mark and no model; a Session needing a sign-in does not enter it.

## Collections

A `SegmentedControl` (**Session collection**) with **Current** and **Archive** maps to
`archived=exclude` and `archived=only`. **Current** is the default, so archived Sessions are hidden
until the user switches. The choice is the search parameter `sessionCollection=archive`; its absence
means **Current** (`collection` already names the Specification's own collection). Switching
replaces the history entry.

## Paging

A secondary **Show more** button under the list loads the next rows; while it loads it reads
**Loading…** and is `aria-disabled`, and a second press is ignored. A page may hold fewer items than
requested, or none, while `nextCursor` is present
([Sessions API, Session list](../../../reference/api/sessions.md#session-list)):

- One load (the first load or one press) follows `nextCursor` until at least one row arrives or the
  cursor ends, at most 4 requests.
- **Activity while paging.** A Session that becomes active after its page was read only moves up,
  above the first page: a later page never repeats it, and it shows at the top once the list is read
  again from its first page ([Freshness](#freshness)). The UI adds no dedupe and no "new activity"
  notice ([Session list, activity order](../../../architecture/ai/session-association-and-list.md#activity-order)).
- **Rows arrived:** they are appended below without scrolling and a polite status says **Loaded N
  sessions**. Focus stays on the button, or moves to the first appended row when the list has ended
  and the button goes away.
- **4 requests, no rows, cursor remains:** the button stays with the muted line **No more sessions
  in this batch. You can keep looking.**, also announced.
- **No cursor:** the button disappears. When a press ends the list without new rows, focus moves to
  the page heading so it is not lost with the button. The empty state shows only with no rows **and**
  no cursor.
- **Failed request:** the loaded rows stay, the line **Couldn’t load more sessions.** appears (and is
  announced), and the button retries the same cursor.

Infinite scroll is not used: the end of the list stays reachable for keyboard users.

## States

| State          | Content                                                                                                                                                                                            |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| loading        | list skeleton under the toolbar                                                                                                                                                                    |
| empty, Current | **This specification has no sessions yet.** plus **New session** when offered                                                                                                                      |
| empty, Archive | **No archived sessions**, no action                                                                                                                                                                |
| failed         | attention alert **Couldn’t load sessions.** with **Retry**                                                                                                                                         |
| 403            | attention status **You don’t have access to this specification’s sessions.**                                                                                                                       |
| Sessions off   | the workspace reports `sessions_disabled` (or the list answers `SESSION_DISABLED`): **Sessions are turned off in this project.** with enabling guidance, without collections; the list is not read |

The Sessions-off explanation MUST name `sessions.enabled: true` in the project's
`.nevo/config.yaml`, a project maintainer as the policy owner, and restarting Nevo SpecFlow.
It also makes clear that a permitted, ready provider is still needed. This is an unavailable
feature, not empty content or a failed read; authorization refusals keep their separate explanation.
Provider setup and other Session interaction work remain outside this first-run guidance.

A transient failure of a refetch keeps the rows already shown; a 403 or 404 drops them, since the
caller may no longer see them.

## Freshness

Refresh-on-action: after this UI's own Session create, rename, archive, unarchive or delete, the UI
resets both collections of the list to their first page (appended pages are dropped) and refetches
them together with the workspace read, whose `revision` does not cover Sessions. What the list shows
stays on screen until the first page is read again (no skeleton). Rows are not live.
