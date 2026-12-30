---
id: design-system.implementation.react.secondary-navigation
type: engineering
title: Secondary navigation
status: current
read_when:
  - adding a contextual Secondary inspector to a workspace
  - navigating between nested inspector screens
  - debugging data refreshes, remounts or default Secondary behavior
summary: >
  Product-neutral in-memory Secondary screen catalogues and lifecycle, distinct from route navigation.
related:
  - design-system.principles.system-boundary
  - design-system.implementation.react.workspace-dynamic-split
  - product.specflow.ui.interaction-model
---

# Secondary navigation

Secondary navigation is an ephemeral in-memory **single active flow**. It is not an application router.
Product routes remain owned by the application router. This is not the global navigation Drawer.

## Ownership

- `AppWorkspace.Primary` renders the main work surface.
- `AppWorkspace.Secondary` is the optional declarative base shown on split-capable layouts.
- A runtime Secondary flow temporarily takes precedence over the declarative base.
- `AppWorkspaceProvider` owns one active flow and its array of page descriptors. Pass `scopeKey={specId}` (or the owning route identity) when the provider stays mounted while the route context changes; a changed scope clears the transient flow immediately. Each scope change is a new generation: its tabs, guards, transition and scroll memory start empty in the same commit, and a navigation operation started in a previous scope resolves `false` as soon as the scope changes — even one still waiting on a guard, without waiting for that guard's answer (the same holds when the provider unmounts) — and never blocks or mutates the new scope, even if the old guard answers later. **The provider generalizes this single flow to several independently open root tabs** (`open` keeps one reserved slot, `openTab` opens one tab per instance id, an optional pinned tab) — see [Workspace dynamic split and Secondary root tabs](workspace-dynamic-split.md) and "Root tabs lifecycle" below.
- Feature code defines available pages in `defineSecondaryStack`, usually in a separate module.
- A page descriptor contains a page name, small page-specific identifiers and an instance key. Do not store React elements or cached domain snapshots in navigation state.
- `useData(rootParams)` resolves current data **once per mounted entry** in a stable host; the header and content consume the same result. A refresh updates rendered props without a navigation transition.
- The pure `secondaryNavigationModel.ts` handles start/push/replace/pop and stale-entry invariants; the provider owns async guards, focus, scheduling and presentation.

## Consumer API

Define a catalogue outside the Primary React component, alongside its screen modules. The
Primary imports only the catalogue and calls `open`; the screen itself imports only the
navigation hook and its page types. The stack does not require an additional feature-owned
React Context. The public declaration is in `@nevo/ui`.

```tsx
interface TodoPages {
  details: Record<never, never>;
  history: Record<never, never>;
  event: { eventId: string };
}

const todoStack = defineSecondaryStack<{ id: string }, Todo, TodoPages>({
  id: 'todo',
  initial: 'details',
  useData: ({ id }) => useTodoSidebarData(id),
  screens: {
    details: { title: 'Todo', component: TodoDetails },
    history: { title: 'History', component: TodoHistory },
    event: { title: 'Event', component: TodoEvent },
  },
});

// In a Primary list or any descendant of AppWorkspaceProvider:
const navigation = useSecondaryNavigation();
void navigation.open(todoStack, { id: todo.id });

// Inside a registered Todo screen:
const stack = useSecondaryStack<TodoPages>();
void stack.navTo('history');
void stack.navTo('event', { eventId });
void stack.back();
void stack.close();
```

`open` always discards the prior flow and starts from its registered initial page.
`navTo('history')` pushes a page inside the current catalogue. Alternatively,
`navTo(changesStack, { id: changeId })` pushes the **initial screen of another module**
without discarding the current flow. Back then returns from File to Changes to Task,
even when the three modules use independent data subscriptions.
`replace` changes only the top page within its current catalogue.
`back` pops a page, and on the root closes the runtime flow.
`close` clears the runtime flow. Asynchronous callbacks from disposed screens cannot operate
on a newer flow.

`AppWorkspace secondaryCloseBehavior="page"` makes the host's Close control return from the active
page to its parent, or close the flow when already at its root. Use it for workspace readers whose
Close means returning to the source surface. The default `"flow"` retains whole-flow Close.
This changes only the host control; explicit `useSecondaryStack().close()` still clears the flow.

A screen may declare an optional `header` component in its definition. The screen
catalogue also declares `actions: ({ data, params }) => WorkspaceHeaderAction[]` and optionally
`actionLabels`. The action declaration is **pure** (no hooks, no side effects) and uses
the same live `useData` result as Header and Content. A custom Header receives only
`{ data, params }` and renders **product content only**, for example a
`WorkspaceHeaderIdentity` with title, status and subtitle. It must not render its own
`WorkspaceHeader`, Back/Close, or duplicate page actions. `AppWorkspace` automatically
renders the shared header frame and injects actions in both desktop and collapsed mobile
without requiring custom headers to forward props or inspecting React elements.

`AppWorkspace` continues to own the system Back/Close controls. When the mobile header
scrolls out of view, the entire declared action set moves to the floating overflow menu;
system Back stays outside it and Close may appear alongside the product actions.
Actions are unavailable while `useData` is not `ready`, avoiding stale callbacks after data
loss. Default Secondary retains its independent declarative header.

For ordinary **application route changes**, the application router's blocking adapter must
await `useSecondaryNavigation().canLeaveScope()` _before_ committing navigation. This
checks the active page's leave guard but does not change the Secondary stack. Once
the route transition has been approved, changing the provider's `scopeKey` invalidates
its flow. Forced context invalidation (logout, revoked global permissions, destroyed
workspace scope) intentionally bypasses leave guards and removes the flow.
Do not treat the `scopeKey` change itself as an ordinary guarded user navigation.
Browser/system Back _between routes_ belongs in that router adapter, not inside feature screens;
Back _inside_ the Secondary is the provider's opt-in `browserHistory` (see "Browser and system Back").

`useSecondaryLeaveGuard` optionally registers a guard for the active page. Navigation checks
the guard before replacing, popping or closing that page; denied transitions leave the state intact.
For an editable screen with a local draft, opt into `preserveOnDataLoss: true` in its
screen definition. Once ready, the screen and its leave guard remain mounted but
hidden/inert during temporary `loading` or `error`, with a visible status message.
`unavailable` represents a confirmed missing entity; `access-denied` represents lost
permission. Both always dispose the screen and its local draft, regardless of this
flag. The feature still owns its authoritative data and permission invalidation;
it must map confirmed authorization loss to `access-denied` rather than a generic
network error. Hidden/inert is not an acceptable protection for revoked data.

This retention option applies **only to the current screen**. After Back, earlier
entries retain identifiers but can remount; the workspace restores the offsets of their registered
scroll containers (see "Root tabs lifecycle"), but if filters, a selection or an unsaved form must survive Back, the product
should explicitly own that state outside the unmounted page, scoped to the flow. Full offscreen
React subtree retention is intentionally deferred.
Avoid synchronizing two owners of the Secondary with effects in product screens.

## Refresh and missing data

The screen host always invokes the stack's `useData` hook while active.
Do not call navigation operations when data changes. `useData` MUST be a normal React hook
whose identity remains stable within one registered stack (TanStack Query, store subscriptions,
or equivalent). The optional header and screen consume one resolved result from an internal host,
not separate hook calls. Use a pure subscription or stable data hook: no data snapshots
in navigation entries.
Do not define screen components or hook factories inside a rerendering React component.
Its discriminated result is one of `loading`, `ready`, `unavailable`, `error` or `access-denied`.
The `loading` member accepts optional `presentation?: ReactNode`, supplied by the product's
`useData(rootParams)` from its existing data/fetch state. Undefined retains the default host loading
notice; an explicit null renders no notice. A supplied presentation owns its copy and single loading
status, so the host does not add another status. It never mounts the ready screen with missing data.
Header Back/Close, action readiness and `preserveOnDataLoss` retain their existing behavior.
No result automatically navigates away. Ordinary refetches should retain a `ready` result when
the previous usable data remains available, then update the `data` prop.

Keep IDs in root/page navigation params. Resolve nested events/files against **current** data in
the owning screen; their absence should show an unavailable state, not stale snapshots.
An entity missing from a filtered list is not necessarily deleted from its authoritative source.

The identity of the active React page is independent of refreshed data. A new page navigation
may remount screens; an ordinary data update must not.

## Presentation

AppWorkspace owns the responsive split/stacked choice and automatic header controls.

The declarative (default) Secondary is shown while `AppWorkspace.Secondary`'s `open` is true
(default `true`); `onOpenChange` gives it a Close. Whether it starts open is the product's choice:
a Secondary that has nothing to show (for example an empty Activity history) may start closed, so
the Primary keeps the space. Take that default when the screen mounts and leave the panel to the
user afterwards: data updates never open or close it, and the user's explicit choice outlives the
screen for the visit (a product visit store keyed by the scope), so a panel the user opened is never
closed because it became or stayed empty. Offer the way back as a Primary header toggle
(`presentation: 'icon'`, `pressed` while the panel shows), as Session (Context) and Specification
Overview (Activity history) do.

Closing a flow returns focus to the control that opened it. If the product remounted that control
while the Secondary was open (a layout change moved it), the workspace finds it again by the
opener's closest `data-focus-key` (for example `document:<id>` on its row) within the opener's
workspace layer, then by its tag, name and text. Key opener rows that can remount.
An opener that stayed on the page beside the Secondary gets the focus without scrolling, because the
person may have moved on in Primary since. Someone who uses the keyboard (`:focus-visible`) is brought to
it, and so is everyone when the Secondary covered it (a full-screen step on a phone, a level below).
On Narrow, the active runtime Secondary replaces visible Primary and Back occupies the navigation
position instead of the global hamburger. On desktop/split with a single runtime flow (no tab
strip), Back and Close are provided by the workspace header. With the root-tab strip shown on
desktop/split, see "Root tabs and local navigation" below. Default Secondary is not part of the
runtime page stack.

A screen that needs more room asks the workspace instead of sizing itself: `opensWide: true` on its
screen definition opens it at the widest split, and `useSecondaryPresentation({ primaryHidden })`
behind a pressed Full width toggle hides Primary while the screen is shown. Both end with the
screen (tab switch, Back, Close, scope change), so the screen never restores anything itself. See
[Workspace dynamic split, "Screen presentation requests"](workspace-dynamic-split.md#44-screen-presentation-requests-open-wide-and-primary-hidden).
Do not reach for the splitter or hide workspace regions with CSS from a screen.

### Root tabs and local navigation (split layout)

The split Secondary's tabs are IDE-style **editor tabs** on a constant 36 px rail, and local depth is a
detail header row in the content instead of a bar under the rail.

On a split layout the Secondary has no 56 px header while the root-tab strip is shown: its
navigation is one **tab rail** (36 px at every depth) and, only while the active tab is deeper than
its root, a **local navigation row** at the top of the tab panel — by default the detail header row
(`←` Back + the screen's `detailHeader`), by opt-in a breadcrumb trail. The rail is deliberately
not aligned with the 56 px Primary header; opening a detail never moves the tabs.

- **When the strip shows.** With 2+ root tabs, and on a split layout already while a pinned tab
  (`useRegisterPinnedSecondaryTab`, for example Session Context) is the only one: the pinned tab is
  a tab from the start, so opening or closing another tab never swaps a 56 px header for the 36 px
  rail under the content (the "jumping screen" the owner reported). The pinned tab has no `x` and
  the rail has no panel-level Close; the product closes the panel from its own control (Session:
  the Primary "Kontekst" toggle). Stacked layouts and a single runtime tab without a pinned one
  keep their header unchanged: a lone flow's header carries the screen's own identity, Back and
  Close, which a one-tab rail would drop.
- **Tab label = root.** `tabs[].title` is the tab's stack ROOT title (`tabLabel(rootParams)`, else
  the initial page's `title`) at any depth. A tab never renames itself to the detail open inside it
  (Work history → a tool action stays "Work history"). Tabs carry no icons.
- **Tab rail.** `ItemTabs density="rail"` (see [Item tabs](item-tabs.md), "Tab look"):
  `--spacing-tab-rail` = one default control = 36 px including the strip's bottom divider, drawn by
  the tabs themselves, so the rail row has no padding or border of its own. Square tabs that touch,
  14 px labels, 1 px neutral separators; inactive tabs sit on the darker `--color-tab-strip`, the
  active tab takes the panel's own surface (no fill, no bottom border) under a 2 px `action-primary`
  top accent, plus primary text. As many tabs as fit are shown, then the `More (N)` menu of the
  hidden ones; below 292 px of strip width the strip becomes the switcher button. The rail keeps the
  screen's declared actions, no Back and no panel-level Close (each closable tab owns its `x`).
- **Choosing the row: `localNavigation`.** A stack declares how its tabs show depth:
  `defineSecondaryStack({ localNavigation: 'back' | 'breadcrumbs' })`, default `back`. The stack the
  tab was opened with decides (`WorkspaceContextValue.localNavigation`). Use `breadcrumbs` only when
  every level is a place worth jumping back to (Tasks › TASK-03 › Attempt 2 › Review); depth alone
  is not a reason. Today no product stack opts in: Work history → ToolAction and Tasks → Task are
  one-level drills.
- **Detail header row (default).** `SecondaryDetailHeaderRow` is the first, non-scrolling child
  of the tab panel (`data-workspace-detail-header`): a ghost `IconButton sm` `←` whose accessible
  name and tooltip are `labels.backToParent(parentTitle)` (Session: `Wróć do: Historia pracy`),
  returning to the direct parent, followed by the screen's declared **`detailHeader`** (a
  `SecondaryScreenDefinition` field: the object's identity, e.g. a ToolAction's title and status
  line; Session's single-ToolAction screen declares `ToolActionHeader` here). The workspace keeps
  owning Back; the screen owns the identity. A screen that declares no `detailHeader` shows Back
  alone, and its own content heads itself as before. The row has no divider and a height cap
  (`max-h-40`, scrolling inside) so a very long title cannot eat the panel; the content below it
  scrolls on its own. Because `header` stays the content of the stacked/mobile header, a
  `detailHeader` is separate from it; wherever the workspace does not host the row (stacked,
  breadcrumbs, no tab strip) the screen shows the same identity in its own content, using
  `useSecondaryDetailHeaderHosted()` (true only while the row hosts it), so it appears exactly once
  in every layout. The first section of a detail starts one section rhythm (20 px) below the row.
- **Breadcrumb row (opt-in).** `SecondaryBreadcrumbRow` (DS `Breadcrumbs overflow="collapse"`),
  same place (`data-workspace-breadcrumbs`), `--spacing-breadcrumb-row` = 24 px with its divider.
  It replaces the detail header row; the screen shows its own identity. Anatomy:
  `← Root › … › Parent › Current`. The leading `←` (`IconButton xs`, accessible name
  `labels.backToParent(parentTitle)`) pops one level; every ancestor segment is an `onPress` button
  that pops straight back to its level; the current level is plain text (`aria-current="page"`),
  truncates with an ellipsis and keeps its full text as `title`. Ancestors are capped (`max-w-48`).
- **Collapse.** Root and current always show, and the leading `←` always returns to the direct
  parent. Below 480 px of measured row width every middle segment folds into one `…` menu (3+ levels
  read `Root › … › Current`); wider, at most four segments show and the oldest middle ones fold
  first. The `…` menu lists the folded levels in order (`collapseBreadcrumbs`).
- **Segment titles** come from the entries, never from data or paths: a screen may declare
  `breadcrumbLabel: (params) => string`; the first page of a stack (the tab root, or another module
  pushed with `navTo(stack, params)`) uses that stack's `tabLabel(rootParams)`; otherwise the
  screen's static `title`. Back uses the same title for the parent. Do not put full file
  paths in titles; a title is a short name.
- **Heights.** The rail is 36 px at a tab root and at every depth; the content (or the detail
  header row) starts right under it. Nothing is aligned with the Primary header's 56 px.
- **API.** `WorkspaceContextValue.trail` lists the active runtime tab's levels root first
  (`{ key, title }`, `trail.length === secondaryDepth`); `backTo(depth)` pops to `depth` levels
  (1 = root) in **one** `pop` transition, consulting only the current page's leave guard, and
  resolves `false` for a depth that is not an ancestor. With `browserHistory`, a jump of N levels
  lowers the desired depth by N and the provider consumes exactly N entries with one `go(-N)`.
- **Not applied** on stacked/mobile (its header Back + title stay, without a Close beside them; at depth >= 2
  the Back is named for the parent via `labels.backToParent`, at depth 1 it is `backToPrimary`, which the
  product sets to "Back to <Primary title>", with no row under the
  header; the strip keeps the 56 px `header` density there; Documents' tab strip keeps its own
  look) and not to a single runtime flow without
  a strip. The pinned/declarative tab has no runtime stack and therefore no local row.
- **Scroll after Back.** Back remounts the parent screen (see "Refresh and missing data" below):
  its local state is what the product keeps outside the screen, but the offset of its registered
  scroller (`AppWorkspaceBody` registers itself) is restored by the workspace (see "Root tabs
  lifecycle"). Measured in
  `SecondaryLocalNavigation.contract.stories.tsx`: a list scrolled to 400 px returns at 400.
- **Verification.** `SecondaryLocalNavigation.contract.stories.tsx` (Secondary at 330 px, 450 px and
  50/50 at 1440: the 36 px rail at root and in a detail, the active tab's surface and primary top
  accent, no icons, the detail header row; deep opted-in Tasks trail at 1440 and 330; long and many
  tabs; 390 and 360 mobile) and the Session's `ManagedSession.workDetail.stories.tsx` (including the
  equal 20 px gaps between a ToolAction's header, PARAMETRY and response).

### Root tabs lifecycle

How the root tabs behave over time, for every product that opens them with `openTab`:

- **Identity is the object.** `openTab` derives the tab id from `definition.id` plus
  `definition.instanceId(params)`. A root tab shows ONE object, so give a stack that can open many
  objects an `instanceId` (the Task id, the Turn id) and a `tabLabel` that tells them apart. An
  already-open id is **activated untouched**: it is never retargeted to the new params, so two
  objects that share an id show whichever opened first. Every entry point of the same object (a list
  row, a summary row, a chat block) calls `openTab` with the same params and lands on the same tab.
- **Inactive tabs unmount.** Only the active tab's screen is mounted. Its **stack** (the entries and
  their params) and its **scroll offsets** survive; everything inside the screen does not.
  **Selection, filters, drafts and expanded rows are product state**, kept outside the screen (the
  Documents pattern), scoped to the tab's object. Nothing keeps a React subtree alive.
- **Scroll is remembered by the workspace** (`secondaryScrollMemory.ts`): on the split layout the
  tab panel records the offset of each scroll container a screen REGISTERED in it, keyed by
  `(tab id, stack entry instance)` and the id the screen chose, and puts it back when that entry is
  shown again (a tab re-selected, Back to a parent entry, the region shown again). Only numbers are
  retained. `AppWorkspaceBody` registers its scroller as `body`; any other scroller registers with
  `ScrollArea scrollMemoryId` or `useWorkspaceScrollMemory`, or opts out; nothing scans the DOM, and
  an unregistered container opens at the top (the contract in
  [Tree panes and scrolling regions, "Scroll memory registration"](component-tree-and-scrolling.md#scroll-memory-registration)).
  The restore follows the content, not a frame count: it is applied once the container is
  registered, declared ready and tall enough, and a wheel, touch, key or pointer press cancels it.
  A screen that restores its own position opts out. A closed tab, a popped or replaced entry and a
  scope change drop their offsets. Stacked layouts keep today's reset to the top; they do not use
  this memory.
- **Switching away asks the leave guard.** Showing another tab (`activateTab`, and `openTab` for an
  open tab or a new one, and `open` when it replaces the slot) leaves the visible tab, whose screen
  then unmounts. The workspace therefore asks that tab's own leave guard first, exactly as closing it
  would; a refusal (`false`) keeps it shown and resolves the call with `false`. Nothing is asked when
  the target is the shown tab, the region is hidden, or the visible tab is the pinned one. After the
  switch the unmounted tab's guard is gone with its screen, so `closeTab` of a background tab and
  `canLeaveScope` (which consults the active tab only) stay correct: anything worth protecting was
  protected at the moment the user left it.
- **Stacked layouts have no per-object tabs in the product flow.** Narrow layouts show one surface
  at a time and Back follows the path (each selection pushes, repeats included). The tab strip
  appears on a stacked layout only when 2+ tabs were opened before narrowing, as a `header`-density
  strip whose active tab owns a real `tabpanel` (`aria-controls` resolves on both layouts).

### Browser and system Back

`<AppWorkspaceProvider browserHistory>` (opt-in, default off) mirrors the Secondary's own `back()`
into browser history so browser Back and the Android back gesture step back inside the Secondary
before leaving the page. Enabled today by the Session screen (`ManagedSessionRoute` in
`specflow-ui/src/features/sessions/managed/routes.tsx` and its Storybook `Environment`) and the
Repository page (`specflow-ui/src/features/git/routes.tsx`).

- **Invariant.** The number of same-URL entries the provider owns above the page's own entry equals
  the number of `back()` calls that hide the region: the active runtime tab's stack length while
  the region is visible, else 0 (a pinned/declarative tab counts 0 — UI Back cannot hide it either).
  So opening the Secondary from hidden adds one entry, `navTo` adds one, `replace` adds none, and
  `openTab` while a tab is already visible adds none (Back from a tab root hides the region, it
  never returns to the previous tab). A tab switch to a deeper/shallower tab re-syncs the count.
- **Browser Back** (`popstate` onto a lower own entry, the base entry, or a multi-step `go(-n)`)
  runs one workspace `back()` per consumed entry, with the normal `pop`/`close` transition, focus
  return and leave guard. A refusing guard keeps the page and re-pushes the popped entry.
- **UI Back/Close/tab close/Escape/scope change** lower the count; the provider consumes the
  surplus with `history.go(-n)` and ignores the resulting `popstate`. Browser Forward onto an
  already consumed entry is neutralised (stepped straight back); it never redoes a page.
- **Router coexistence.** The URL is never changed. Pushed entries copy the current
  `history.state` (TanStack's `__TSR_index`/`__TSR_key`/`key`) plus one
  `__nevoWorkspaceHistory: { owner, depth }` marker, through the unpatched
  `History.prototype.pushState` — so a router that patches `pushState` is not notified, and its
  `popstate` index delta is 0 (a same-href re-match, no remount). `go(-n)` is issued only while the
  provider's own entry at the committed depth is current, so it can never undo a route navigation.
  If another entry is on top (a route push or a `replace` that dropped the marker), the provider
  re-bases on top of it instead.
- **Lifecycle.** Only the first enabled provider mounted on a page owns history; later ones stay
  in-memory. Unmount never traverses (its entries may sit below a router or Storybook manager
  navigation); entries a dead instance leaves behind ("orphans": reload, route return) are skipped
  with one `go(-depth)` when browser Back lands on them. Inert without `window` (SSR).
- **Storybook.** In `iframe.html` inside the manager, the iframe's pushes join the top-level joint
  session history, so the phone's Back pops them before the manager's own entries.

Serialization of transient pages (restoring a Secondary page from a URL or after reload) remains
**out of scope**. The current implementation preserves the mounted active page across ordinary `ready`
refreshes. Without `preserveOnDataLoss`, non-ready states replace the screen content
and can discard its local draft or leave guard. `access-denied` and `unavailable`
always unmount current content, even if retention is enabled. A previous screen reached via Back is
mounted afresh unless the product stores its state outside that component. This prototype
does not persist offscreen screen-local state.

Stack catalogue types constrain `navTo` for each declared set of pages, but the generic
`useSecondaryStack<TPages>()` parameter is currently asserted by the caller and is
not tied statically to its rendered catalogue. The runtime rejects unknown screen names.
Do not claim full end-to-end catalogue-type inference.

## Agent checklist

1. Read this document and `design-system.implementation.react.component-guidelines`.
   Name deeper levels with `breadcrumbLabel` when the page title is a page type, not the object.
2. Keep feature stack catalogue, screen components, and Primary list in separate modules when substantial.
3. Open with the root entity ID from Primary, not with a React node or stale domain object.
4. Use `navTo(page, { childId })` for contextual depth. Read the current entity from `useData`.
5. Treat missing nested records as a screen state, not navigation.
6. Render no custom Back or Close button when the workspace already provides the action.
7. Add Storybook interaction cases for root replacement, Back/Close, refresh without remount,
   and unavailable entities. Confirm narrow stacked and wide split.
8. Do not call removed `setSecondary/pushSecondary/popSecondary/closeSecondary` APIs.

## Verification

The canonical Storybook examples in
`packages/nevo-ui/src/app/workspace/examples/SecondaryStackExample.stories.tsx`
and `CrossFeatureNavigationExample.stories.tsx` exercise deep Todo navigation,
Task → Changes → File across independent modules, scoped invalidation, refresh
without remounts, unavailable nested events/root entities and mobile Back.
`SecondaryHeaderActionsExample.stories.tsx` verifies declarative Save/Refresh/Open full view
actions on desktop and collapsed mobile headers.
`AppWorkspaceSecondaryPresentation.contract.stories.tsx` verifies a screen that opens wide and
hides Primary (Full width) on the dynamic and the fixed split.
`WorkspaceContext.contract.stories.tsx` covers a shared header/body data source,
retention of a hidden editable draft during temporary failures, and its disposal on revoked access. The CRM example provides an independent
consumer. Keep every legacy runtime-node navigation API removed from code, tests and exports.

## Cross-feature composition

Independent modules export their screen catalogues (or factories) and accept only the
navigation capabilities they need. Wire Task → Changes → File at the application
composition root rather than importing all modules into one catalogue; use lazy
callbacks for cyclic connections if necessary. Do not add a global registry or
new feature contexts simply to navigate between these modules.

The public generic `useSecondaryStack<Pages>()` currently relies on the caller's
asserted page type, as noted above. Keep the runtime unknown-page check; complete
static catalogue coupling is a separate follow-up, not a prerequisite for this flow.

### Measured split capability

Products can call the public `useWorkspaceCapabilities()` inside the shell to read
`supportsSplit`. It uses the same measured available workspace width as `AppWorkspace`
(including a narrow workspace in a wide browser window) and the fixed-preset threshold
(840px): it answers "can a non-stacking Secondary be shown", the shell-level hint for
registering a pinned tab or choosing a side-panel toggle over a Context button. Do not import
shell internals or derive this decision from browser width.

It is **not** the workspace's layout. A `split="dynamic"` workspace splits a runtime
(stackable) Secondary from 730px (400 + 330), so between 730 and 839px the workspace is split
while `supportsSplit` is still `false`. Content rendered inside `AppWorkspace` that depends on the
layout (scroll ownership, sticky versus fixed overlays, density) reads `useWorkspaceLayout()`
(`{ mode: 'split' | 'stacked', primaryScrollOwner: 'local' | 'ambient' }`), which `AppWorkspace`
publishes from the layout it resolved; see
[Workspace dynamic split](workspace-dynamic-split.md#resolved-layout-vs-shell-capability).

Secondary content that establishes an inline-size container must declare its supported
content width (for example `w-content-standard max-w-full`) and use `AppWorkspaceBody`
for scrolling. An intrinsic-width surface cannot measure content through size containment.

Use `AppWorkspaceBody scroll="area"` for the shared `ScrollArea` edge indicators and
viewport on a desktop surface. On stacked layouts the host already owns `ScrollArea`;
the body then contributes content and padding without nesting another scroll viewport.
In `scroll="area"` mode `className` styles the ScrollArea root; refine the padded content box with
`contentClassName` (merged after the `padding` preset) instead of wrapping the content in an extra
padding element. A page uses `padding="page"`: 16 px at the sides, and above and below 16 px on a
phone and 24 px from `md` up.

### Workspace width fit

`AppWorkspace fit` decides how wide the workspace is in split-capable (Wide/Compact) layouts.
Stacked layouts always fill the available width, whatever the value. The resolution lives in
`resolveWorkspaceFit` (`workspaceSizing.ts`) and is covered by `workspaceSizing.test.ts`.

| `fit`               | Primary only                                                                        | Primary + Secondary                                                 | Use for                                                                   |
| ------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `content` (default) | fills the available width                                                           | fits intrinsic content (`max-content`), centred with the navigation | ordinary pages; unchanged default                                         |
| `available`         | fills                                                                               | fills; the split shares follow `split`                              | editors, detail workspaces and other surfaces that use all measured space |
| `bounded`           | the Focused frame: `min(available, workspace-focused)`, centred once at its maximum | fills, like `available`                                             | Focused Primary-only pages (collection lists, creation flows)             |

`bounded` is the Focused frame of the
[Bounded workspace rule](../../principles/layout-and-containment.md#bounded-workspace-rule). It
resolves to its own `data-workspace-fit="bounded"` only while the page is Primary-only beside a
persistent navigation (the shell reads only the outermost marker, so a nested workspace never
changes the frame). `AppShell` then asks for the `workspace-focused` token as the surface width
(`--spacing-workspace-focused`, 90rem, border included) and the surface's existing maximum
width (the row minus the navigation and the gap) clamps that to the available width, so the frame fills like
`available` below the maximum. Only once the frame stops at the maximum does the shell row's
`justify-center` centre navigation and workspace as one group, and the surface becomes inset. The
rule is pure CSS: no width is measured to decide it, and every Focused screen has the same frame, so
moving between them changes nothing. With a drawer navigation or a shown Secondary it resolves to
`available` and sizes its regions exactly like `available` (the split shares are computed from the
whole available width). The Primary's
`AppContent` and its `AppWorkspaceBody` scroller fill the frame, and the content keeps its own
widths inside the scroller, left-aligned: an `AppContentContainer align="start"` reading column or a
`w-content-form` column, with bounded scan columns for a list (see the layout rule's "A reading
column inside a wider pane"). Do not
combine `bounded` with ad-hoc `max-w-[…]` or centring wrappers on the workspace.
`AppWorkspaceFit.contract.stories.tsx` covers the three values: `Available*`, `Content*`, and
`Bounded*` contracts that assert the frame fills below the maximum (1366/1440/1600/1700), is the
token width and centred above it (1720/1920/2560), so it is continuous across the switch at about
1708 px, and fills in drawer (1024), stacked (390) and with a Secondary, where the regions keep
their `available` shares.

**Nested workspaces.** Only the outermost `AppWorkspace` sizes the shell surface: `AppShell` matches
its fit marker alone (`:not([data-workspace-fit] *)`). A workspace rendered inside another
workspace's region sizes only that region with its own `fit` (`available` fills the region, and a
nested `bounded` fills it too, since the region is narrower than the Focused maximum), so it can
neither turn a full-width page into a Focused frame nor widen a Focused frame. The default
`content` fit keeps its intrinsic width with a Secondary. `NestedAvailableInBounded{1600,1920}Contract`,
`NestedBoundedInAvailable1920Contract` and `ContentIntrinsicWithSecondary1920Contract` cover these cases.

**Stacked close.** Back and Close never appear together on a stacked layout. By default
(`stackedSecondaryClose="hide"`) the Secondary's own close action (the trailing `x`, and the matching item
of the compact row) is not rendered while the layout is stacked, where Back already leaves the Secondary and
the second control only repeats it. `show` is an explicit opt-in for a stacked surface whose Close means
something Back does not; no product surface uses it today. Split layouts keep the close action.
`AppWorkspace` tests cover both values.

**Stacked Back targets.** Every header Back names its target ("Back to <parent>"; never a bare "Back") and
leads to a defined parent, not to raw browser history:

- a Secondary at depth >= 2 pops to its parent (`labels.backToParent(parent title)`);
- a Secondary at depth 1 reveals Primary (`labels.backToPrimary`), unless the product parent of the visit
  is another routed surface: `stackedRootBack` then replaces that step (a document opened from the
  Specification Overview returns there) and `labels.backToPrimary` names that parent;
- a routed Primary that is a subordinate screen (`AppWorkspace.Primary back={{ label, onBack }}`) shows
  its Back in place of the navigation trigger on a stacked layout; split layouts ignore it, because the
  location trail carries the way back. Root screens (peer areas of the navigation) never get one and keep
  the navigation trigger.

The Back is the icon-only `IconButton` (36 px visual) whose hit area reaches 44 px on coarse pointers.

**Capped Primary (opt-in).** `primaryMaxPx` is the maximum width of the Primary region in px. Primary is
its share of the split but never wider than the cap, and Secondary takes the rest (`capPrimaryWidth`), so a
list beside a document does not grow to 575 px at 2560 while the document keeps empty space. It applies to
every `split` value whenever a Secondary is shown in a split layout; it does not apply to the stacked
layout or to a Primary without Secondary, and it has no practical effect with `fit="content"`. Use it with
`fit="available"`. The prop stays general (no type restriction to `split="secondary"`): the rule is one
sentence and a cap that is not reached changes nothing. The default is no cap. In the 1/3 : 2/3 range
(workspace below 1080 px) the share is below any sensible cap, so the share stays: 1108 px viewport
(840 workspace) gives Primary 280 px. `CappedPrimary*Contract` stories cover 1108/1280/1440/1920/2560,
the stacked layout and the uncapped share.

The shell-owned workspace surface has an edge border (`border-l`, plus `border-r` and a rounded top-right
corner when inset, that is narrower than the available width). `AppShell` measures the surface to decide
the inset edge. `AppWorkspace` asks it to re-read that width from a layout effect whenever its resolved
fit changes, so a route change between a Focused and a full-width screen paints the right edge in the
first frame; the coalesced `ResizeObserver` keeps covering window resizes. `AppShell`
publishes two widths through the workspace context: `availableWidth` (the surface border-box, which decides
split/stacked mode and the dominance thresholds) and `contentWidth` (`availableWidth` minus
`APP_WORKSPACE_EDGE_BORDER` per border, `resolveWorkspaceContentWidth`), which the Primary/Secondary max
widths are computed from, so a Secondary never exceeds the surface content box by the border width.
Never compensate with a `-1px` on a region. The `SecondaryFitsSurface*` contracts cover 1280-1600.

### Bounded content scrolling

`AppWorkspace` defaults to `scroll="workspace"`, retaining the mobile host-owned scrolling
described above. Use the explicit `scroll="content"` opt-in for a workspace whose regions contain
bounded editors, composers, or readers with fixed controls. This applies to Primary, declarative
Secondary, and runtime Secondary pages in that workspace; it does not change split proportions,
navigation, or the Secondary lifecycle.

In content mode the mobile host keeps its header and system Back/Close controls fixed and provides
a height-constrained content region instead of an outer `ScrollArea`. The content owns scrolling:
use `AppWorkspaceBody scroll="area"` for an ordinary reader, or the editor's own scroll viewport.
Keep file identity, toolbars, save actions, and composers outside that viewport. Flex/grid ancestors
must retain `min-height: 0` and the content must fill the available region. A native read-only
scroll region also needs keyboard access. Do not recreate a second outer product scroll container.

Content mode does not install `AppContentScrollProvider` on mobile, so `AppWorkspaceBody` retains
its own bounded scrolling behavior. The mobile floating action replacement is unnecessary because
the shared header remains visible. Default workspace mode and its scrolling header/floating actions
remain unchanged. `AppWorkspaceScroll.contract.stories.tsx` verifies a 320×740 editor, fixed controls,
internal scrolling, and preservation of the default mobile scroll owner.

### Anchors under the floating navigation row

In stacked (mobile) mode the in-flow header scrolls away and the fixed floating navigation row overlays
the top of the same scroll viewport. `AppWorkspace.css` owns that zone with two custom properties, so no
page ever computes pixel offsets:

- `--workspace-overlay-top`: where the row sits (`max(0.75rem, env(safe-area-inset-top))`), used by
  `.mobile-floating-navigation { top }` and the scroll area.
- `--workspace-overlay-inset-top`: row top + default control height + 0.5rem, set on
  `.mobile-workspace-scroll-area` and applied as `scroll-padding-top` of `.mobile-workspace-scroll`.

`scrollIntoView`, `#hash` navigation and focus scrolling honour `scroll-padding-top`, so targets
(for example `#tasks-heading`) land below the row (WCAG 2.2 2.4.11 Focus Not Obscured). Products only
provide an `id`/focusable target and keep calling `scrollIntoView({ block: 'start' })`; there is no
per-target marker attribute and no `scroll-margin-top` is required. Descendants that need the zone
(for example a sticky element inside the page) can read `var(--workspace-overlay-inset-top)`.
The properties do not exist in split/desktop mode or in `scroll="content"` workspaces, which have no
overlay. `AppWorkspaceScroll.contract.stories.tsx` verifies 390 and 320 (including `#tasks-heading`
through `location.hash`) and a safe-area override.

The workspace container (`group/workspace`) clips with `overflow: clip`, never `overflow: hidden`:
a hidden box is still a scroll container, so a `scrollIntoView` or a focus inside a Secondary that
is still sliding in scrolled the container toward it against the running transform, which a phone
paints as two offset copies of the screen. A clipped box cannot be scrolled by anyone. A screen
that scrolls to a target in its own `scroll="content"` scroller (Work history at a stage) moves only
that scroller, since `scrollIntoView` also scrolls the window. `MobileTransitionHarness.stories.tsx`
and the Managed Session `WorkRowOpensItsStage` / `ContextSlidesInAsOneScreen` plays assert that no
ancestor of a sliding surface is ever scrolled.

### Reaching Primary's ambient scroll element, and the bottom safe area

Any surface's content (Primary or Secondary) reads the scroll a stacked surface owns for it with
`useAppContentScrollOwner()`: `{ element, coveredTop() }` on a stacked surface (`element` the
page `ScrollArea` viewport once mounted, `coveredTop()` the header band the floating navigation
row covers once the header scrolled away), `null` where the content owns its scroll (split,
`scroll="content"`). A screen that keeps a reading position or brings an entry to the top (Work
history) writes this element on a stacked layout: its own `ScrollArea` viewport never scrolls
there, since the stacked surface scrolls its whole page.

A Primary that needs imperative access to its own scroll position under the default
`scroll="workspace"` — auto-scroll-to-bottom on new content, near-top infinite-load of older
history, away-from-bottom ("jump to latest") detection, or reserving space for its own
bottom-floating control — cannot keep a local scroll ref the way a `scroll="content"` consumer
does: in stacked (mobile) mode the scroll viewport is the `ScrollArea` `AppWorkspace` itself owns
for the collapsing-header pattern above, not an element the consumer renders.
`useWorkspacePrimaryScroll()` (exported from `@nevo/ui`) returns that element, or `null` when there
is none to read. Which of the two a Primary is in follows the layout `AppWorkspace` resolved, read with
`useWorkspaceLayout().primaryScrollOwner` (`'ambient'` / `'local'`), not the shell hint
`supportsSplit` (they differ between 730 and 839px):

- Stacked/mobile: the live `.mobile-workspace-scroll` viewport element, the same node the collapsing
  header above measures. Updates (including back to `null`) whenever the layout transitions in or
  out of stacked mode, following `MobileRuntimeSurfaceRegion`'s own mount/unmount.
- Split/desktop: always `null` — `RuntimeSurfaceRegion`'s split branch renders no scroll affordance
  of its own (unchanged by `scroll`), so the consumer still owns and renders its own scroll
  container there, exactly as it always has.

A consumer that owns a bottom-floating control (a Composer) alongside this needs two different
techniques depending on which of the above applies, not one portable CSS rule: on split/desktop,
where the consumer's own scroll container is a plain single-level box, `position: sticky` on that
control (as the container's own last flow child) reserves its own space and sticks correctly. On
stacked/mobile, `MobileRuntimeSurfaceRegion` interposes clipping wrappers between Primary's content
and the real scroll viewport (for the rounded sheet surface and the slide transition), so a plain
`position: sticky` there sticks to the nearest clipping ancestor instead of the real viewport and
does not visually anchor; `position: fixed` is required instead (it escapes those ancestors unless
one is mid-transition-`transform`, in which case it correctly slides with the surface), and since
`position: fixed` reserves no space of its own, the consumer must still measure the control's
rendered height and apply it as real bottom padding on its own scrollable content.

`--workspace-overlay-bottom` (set on `.mobile-workspace-scroll-area`, `AppWorkspace.css`) is the
bottom-edge counterpart to `--workspace-overlay-top` above: `max(0.75rem, env(safe-area-inset-bottom))`,
read by a fixed/sticky bottom control as its own `bottom` offset so it clears the home-indicator/
gesture-bar safe area the same way the floating navigation row clears the status bar. It carries no
`scroll-padding-bottom`/inset counterpart — unlike the top row, which is a `nevo-ui`-owned overlay
over consumer content, a bottom control is the consumer's own element, so the consumer reserves its
own space (see above) rather than `AppWorkspace.css` doing it generically. A split/desktop consumer,
which has no `.mobile-workspace-scroll-area` ancestor, reads the same variable with its own fallback
(`var(--workspace-overlay-bottom, 0.75rem)`).

### Header actions

`WorkspaceHeader` (and the Secondary header, through the same `WorkspaceHeaderFrame`) takes
`actions: WorkspaceHeaderAction[]`:

```ts
{ id, label, primary?, disabled?, busy?, tone?: 'neutral' | 'danger', onPress,
  icon?: IconGlyph,
  presentation?: 'button' | 'icon',      // 'icon' requires `icon` (type-enforced): IconButton sm + Tooltip(label)
  direct?: 'wide' | 'always' | 'never',  // default: primary -> shown directly, everything else -> 'never'
  pressed?: boolean,                     // icon actions only: toggle state, see below
  labelWhenWide?: boolean,               // non-primary icon actions: icon + label from the split width on a wide header
  group?: 'display' | 'actions',         // complete menu only: section, default 'actions'
  checked?: boolean,                     // toggle state, both menu modes; wins over `pressed` for icons too
  shortcut?: string }                    // trailing hint in the menu row, e.g. 'Ctrl+S' (both menu modes)
```

- Budget: **2 direct actions on wide headers, 1 on narrow**; the rest go to the `•••` menu in input
  order. A `tone: 'danger'` action is never direct. When more actions qualify than the budget allows,
  `direct: 'always'` wins, then the `primary` action, then `direct: 'wide'` in input order. Direct actions
  render in input order with the filled `primary` last.
- "Narrow" is the **measured** width of the header frame (`WORKSPACE_HEADER_NARROW_MAX_WIDTH`, 384px,
  `ResizeObserver`, `data-workspace-header-density`), not a CSS-only query, because menu membership depends
  on it and menus portal outside any container query. A direct text `primary` with an `icon` collapses to
  an icon-only button on narrow headers (as before, now driven by the measured density).
- `busy: true` marks an action that is running (for example Save while it commits): a direct action
  stays focusable with `aria-disabled` and ignores presses, so keyboard focus is not dropped; the menu
  lists it as disabled.
- A menu action that moves focus itself (for example mounts an inline input) sets
  `onMenuClosed: () => void`. The menu then does not return focus to the `•••` trigger; it calls the
  handler once it has closed and no longer traps focus, so the consumer needs no timers or retakes.
- An icon action's `label` is its accessible name and its tooltip (also on keyboard focus).
- `labelWhenWide: true` on a direct non-primary icon action shows the label beside the icon from
  the split width (`useWorkspaceCapabilities().supportsSplit`) on a wide header, as a neutral
  `ghost` `Button sm` (same `aria-pressed` and selected style as the icon toggle, never the filled
  primary look); below the split width (a phone) and on a narrow header it keeps the icon-only
  button with its tooltip. A header outside a measured workspace follows its own width only. Use it
  for page-level toggles (Work history's **Show every operation**, a tool detail's **Wrap lines**).
- The stacked floating row (`compact` density) lists **all** actions in `•••`, a superset of the in-flow
  header (which is `inert` while covered), so nothing is exposed twice.
- **Icon toggles.** On non-primary icon actions, `checked ?? pressed` is the **same effective state**
  for direct `IconButton` `aria-pressed` and menu `menuitemcheckbox` `aria-checked`. With neither set,
  no toggle state is exposed. `checked` takes precedence when both are provided, so direct and menu
  representations cannot disagree. While pressed, the toggle (icon-only or labelled) is accent-tinted
  (`bg-action-primary/15`, icon and words in `action-primary`: blue is active); the icon
  and label keep naming the action, never the state. In the menu the check sits in the trailing
  slot. `checked` and `shortcut` work in both menu modes; a row with both shows shortcut then check
  (in `content-primary`). `pressed` on a `primary` icon action is forbidden by the type.
- **Complete menu.** `menu="complete"` on `WorkspaceHeader` / `WorkspaceHeaderFrame` (and the header read by
  `CompactWorkspaceActions`) makes the `•••` menu list **every** action, promoted ones included (same id
  and label; the duplication is intended and carries no marker). Rows are split into DS `MenuGroup`s with
  `MenuLabel`s, `display` (options and toggles) above `actions`, joined by one `MenuSeparator`; an empty
  group renders nothing. Each group is labelled for assistive technology by its visible heading.
  Section labels come from `labels.menuDisplay` / `labels.menuActions` (default `Display` / `Actions`);
  the complete menu scrolls within the available viewport height. `shortcut` shows only where provided.
  The direct budget, one primary last and never-direct danger are unchanged. The default
  (`menu="default"`) keeps the overflow-only menu
  (`group` is ignored there).
- **Secondary stack screens.** A screen definition takes `menu?: 'default' | 'complete'` next to `actions` and
  `actionLabels`; the runtime passes it to `HeaderOutlet` (in-flow header) and `CompactScreenActions`
  (floating row), so the stacked layout lists every action too. `useSecondaryNavigation()` also reports
  `isOpen`, true while a contextual flow is open (false as soon as it closes, even while it slides out), so
  a host can tell an open stack from one the user has just left.
- `resolveWorkspaceHeaderActions(actions, 'wide' | 'narrow' | 'compact')` is the pure resolver
  (`true`/`false` still mean compact/wide). Document view: `[{ id: 'edit', icon: 'edit',
presentation: 'icon', direct: 'always', ... }]`; edit: `[preview (icon, direct: 'wide'), save (primary,
direct: 'always'), discard]` -> wide `[eye][Save][•••]`, narrow `[Save][••• Show preview, Discard]`.
