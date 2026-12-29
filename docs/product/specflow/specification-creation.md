---
id: product.specflow.specification-creation
type: product
title: Create Specification and select its workspace
status: current
scope: specflow
areas: [ui, workflow]
read_when:
  - designing the Create Specification screen
  - describing branch defaults, target selection or workspace placement
summary: >
  Create form choices, accessible blocked submission and workspace/branch defaults;
  links to the separate Git refusal and progress/retry owners.
related:
  - reference.api.specflow-specification-operations
  - reference.api.operation-progress
  - architecture.runtime.specflow-lifecycle
  - product.specflow.specification-create-admission-and-errors
  - product.specflow.specification-create-progress
---

# Create Specification and select its workspace

## Related Create contracts

- [Git admission and error feedback](specification-create-admission-and-errors.md): protected branches,
  not-applied refusals and uncertain outcomes.
- [Submission, progress and return paths](specification-create-progress.md): immutable operation identity,
  status monitoring, progress steps and reopening the retained draft.

## User choices

Creating a Specification requires a title (maximum 200 characters at HTTP). The three placement
choices are: **Current project checkout** (primary), **Existing workspace**, or **New workspace**
(managed Git worktree when available). A field being optional in the API does not itself mandate
a corresponding visible control in UI.

The **Create** action and the one reason it is unavailable (or essential operation status)
stay visible at the bottom of the screen at every width, on one line (the hint first, the action at
the end), in a bar as high as the navigation's account row, and the form scrolls above them. On a
phone the page scrolls as on every other screen: its header leaves with the content, the shared
[floating controls](ui/shell-geometry.md#floating-controls-on-mobile-208) take over, and the bar
stays fixed at the bottom. What
went wrong after a submit is explained at the end of the form, above that action.

**Layout (owner acceptance #228, 2026-12-13).** The Focused form is a sequence of
independent sections: the way to start, Name above the multiline optional Goal, Specification type and documents, Workspace
and its settings, then Agent on the agent path, then Create. The workspace title stays visible; the body
keeps one screen-reader H1 as its focus target, without repeating the title or introductory copy. Reading and keyboard order follow
that sequence. The form remains left aligned and at most 72rem wide. Name and
Goal end on the same right edge as every other section and are never side by side: the taller Goal would only leave a gap
under Name. The archetypes are compact choice tiles with the selected state of the workspace and agent cards. What the
choice causes is quieter: the documents (each name with its file as secondary text, the always created ones marked
**Required**) and the first step's name; stacked, they sit on the same thin line as the settings of a workspace. Specification type/documents and workspace/settings each own their local split, with the same two columns,
from a 56rem form container, stacking below it. Space alone separates the sections, without rules: 40 px between
sections (32 px on a phone), 24 px between blocks of one section, 16 px under a heading.
Stacked, a selected workspace tile is followed directly by its own settings, before the next tile;
the settings of a new workspace are then a short summary with **Change settings**, which opens the
rows. They open by themselves when one of them blocks Create or takes the focus. There is no global pair of columns, preview panel or Secondary.
The Manual path has no Agent section and reserves no empty space for it. Agent configuration stays
available before an archetype is chosen and independent of archetype/workspace changes. First-step
information and an owner-first/no-workflow remedy belong with Specification type and documents. The shared
AgentConfiguration owns provider presentation across Create, New Session and Run with agent;
its responsive composition follows the shared
[Starting a Session](ui/full-session.md#starting-a-session) contract.

**When Create is blocked.** A Create blocked by the form's own values stays a focusable submit button
marked `aria-disabled="true"` (it is announced as unavailable, never `disabled`). Activating it
(click, Enter or Space), or pressing Enter in a field, never submits and sends nothing: it announces
the blocking reason in the form's live region and moves focus to the first faulty field in the
form's order (the name, the archetype, then the workspace and Git fields: the tile, the existing
workspace, Start from, Merge into, the slug, the branch name), brought into view with its message.
A field that is led to is always brought into view above the pinned footer.
The blocking reason itself is one quiet action that leads to the field; it does not repeat a second instruction. With several problems at
once it always leads to the first one in that order. Fields validate inline with `aria-invalid` and
a message tied to them by `aria-describedby`; a missing value (the empty name, an empty picker) is
flagged only once the owner typed and left the field empty, or tried Create, never before. A reason
no field can fix (options or archetypes loading, no permission, nothing installed) is named in the
footer without the action. Locked states (no permission, an operation in progress) still disable the
button.

**First-run availability.** A confirmed unavailable catalogue takes precedence over missing user
input: entering a name cannot repair definitions. The blocker belongs directly under Specification type,
not in a top-level alert or duplicated pinned-footer panel (owner refinement of package B).
Show a disabled field without an empty list affordance, one compact explanation and **How to add a
specification type?** (invalid definitions: **How to fix it?**). Keep name and goal editable. Create remains
unavailable and is associated with the inline reason through `aria-describedby`; activating it sends
nothing and does not blame the name field while project configuration blocks creation.

The instruction opens the existing responsive details pattern (right Drawer in split layout,
bottom sheet in stacked layout). Missing definitions: name Project Home and the non-overwriting
`nevo-specflow definitions install --add-missing` remedy, then refresh. Invalid installed definitions:
run `nevo-specflow definitions validate` and repair the reported files under `.nevo/definitions`.
The installer does not repair edited invalid files. Keep technical commands behind the details
action. A failed refresh explicitly reports failure, retains the draft and offers Retry. After
successful recovery, focus moves from a disappearing refresh control to the selected/first radio
only when the user has not moved focus elsewhere. Engine authorization and commit policy remain
authoritative for every command. Pending reads, failed reads and unavailable options stay distinct.

When New workspace is disabled because managed Git is off, its existing explanation identifies
`git.enabled: true` in Project Home's `.nevo/config.yaml`, saving the change in Git and refreshing the
options. It does not promise that enabling Git bypasses branch policy, filesystem availability or
other Engine checks. The three workspace cards keep their existing layout and selection behavior.

Display branch, Spec count and availability from `create-options`. Disabled, detached and
(Git enabled) protected-branch workspaces cannot be selected. A dirty existing checkout can still be suitable for adding another
Spec, while future integration requires an eligible clean attached destination. A missing branch
name gets neutral fallback copy and workspace ID, never an invented filesystem path or branch.

For a new workspace, **Start from** is the source commit/ref; **Merge into** is a separate
decision. The project's default `baseRef` can be a branch of the remote (`origin/main`), `HEAD`,
a full SHA or tag, not necessarily a local branch listed in `baseRefs[]`. Leaving a value untouched omits its request override;
explicit user selection sends it. A custom merge destination pins a verified registered
workspace's checked-out branch and incarnation. Explicitly selecting primary differs from
following the configured default if primary currently uses another branch.

With a Git remote and no configured base, **Start from** shows the integration branch on the remote
(`origin/main`), and the branch picker lists it before the local branches. The form fetches in the
background when it opens and when its window gets focus back (at most once a minute) and reads the
options again after a fetch. It does not wait for the fetch, and without a connection it keeps the
last fetched state. Create fetches again by itself.

**Committed configuration of the starting point.** Before submit, every offered starting branch
reports whether its commit contains a regular `.nevo/config.yaml`, valid YAML and a `runtime`
object. The starting-branch picker gives the full option width to the branch name, followed by its
workspace metadata and then the short cause when unavailable. Available branches appear first;
unavailable branches are grouped under a separate **Unavailable** section (collapsed by default in
long lists, yet still findable through search). Long branch names wrap in full. Selection uses the
shared Select/Combobox subtle background and right check icon in a reserved trailing gutter. This does
not change the workspace cards.
An unusable branch stays visible but cannot be chosen by pointer or keyboard; this never depends on
whether the person reads its explanation. The cause identifies a blocking availability state, not
branch metadata or a warning that can be ignored. The cause names the specific reason:
missing file, non-regular file, invalid YAML or missing runtime configuration. The selected source has a short actionable error on the Start from row (also used by the footer):
"Cannot start from this branch. Choose another branch." A quiet **Why?** action opens the existing responsive details pattern: a right-side Drawer in
split workspace layout, a bottom sheet in stacked layout. It explains the problem only when requested: a new workspace starts from a saved commit and
needs SpecFlow configuration; uncommitted configuration changes in the current folder are not
copied. It states the specific configuration defect, then offers choosing another starting branch or fixing
`.nevo/config.yaml` and saving the change in that branch’s Git history (commit). Create
stays unavailable and leads to Start from using the existing blocked-submit focus guidance. If the
configured or remembered source is unusable, activating Create or submitting with Enter prepares and
sends no creation request. Detailed repair instructions stay in **Why?**, rather than in every option.
When the selected source is usable but other branches are not, the opened source row offers
**Unavailable branches** with the same explanatory Drawer and repair guidance. The person can inspect
that guidance without selecting an unusable branch.

When the configured source and every listed branch are unusable, Start from instead shows a
danger-colored blocking message above its value or picker: **Cannot create a new workspace. No
branch has valid SpecFlow settings.** Its **How to fix it?** action opens the same responsive
Drawer with repair and refresh instructions; neither the field nor its footer prerequisite
suggests choosing another unavailable branch. The picker remains inspectable, with all options
unavailable, and Create/Enter still send no request. A usable configured tag or commit prevents
this state even when all listed branches are unavailable.

In this all-unavailable state, the picker uses the message-only invalid appearance: its visible
error and accessible invalid/error associations remain, with a neutral resting border and one
normal focus border. The text-sized details action uses the action color, hover and focus
feedback. The Drawer opens with the specific cause, followed by **What this means** and **What
to do**; it does not repeat the form's blocking message.

The initial starting point prefers the configured default when usable (including `HEAD`, a tag
or a SHA); otherwise it prefers the usable integration branch, then the first usable local branch.
If none is usable, the configured default stays visible with the blocking explanation. An automatic
alternative is sent as an explicit `target.baseRef` override, so the displayed source and the source
Create uses always agree. Change prefills this preferred value and Restore default returns to it.
A base without the file is named with what to do: "origin/main has no .nevo/config.yaml. Push it, or
start from a local branch."
This check concerns only the starting commit of a **new workspace**; adding a Specification to an
existing/current checkout is unaffected. The Engine repeats the same check at admission, and
`GIT_BASE_CONFIG_MISSING` retains its dedicated post-submit explanation for a changed base.

**Merge into** names a **workspace** (the contract's `integrationTargetWorkspaceId` is a workspace
pin; the default is the primary workspace on the project's integration target branch): show the
workspace as the primary text and its branch as a secondary branch chip. **Start from** and
**Branch name** are branches. The settings of a new workspace are **three decision rows**: Start
from, Merge into and Branch name, under a quiet label that says whether Create uses the defaults or
which of them were changed. Each row shows its label, the value Create will use and one quiet text
action: **Change**, or **Restore default** while the row is changed. Changing Start from or Merge into
replaces the value with its picker in the row; changing Branch name reveals the slug and branch
fields under the row directly (no further switches). All three actions look the same, and each is
named for its row, starting with its visible text (for example _"Change: Start from"_). The action
follows its value directly. On a narrow
screen the label and the action share the first line and the value takes the second. The rows sit
in the section without an accent container, new separators or switches. Every branch in the section
uses one shared presentational piece (`BranchRef`: one icon size, the `code-md` token, no
parenthesised or colon variants). A caveat about the default merge target (for example uncommitted
changes in the primary workspace) is a quiet inline note on the Merge row; it never blocks Create.
A row with nothing to choose from (no local branch to start from, no workspace that can be a merge
target) has no action and says why on the row. The worktree folder is a last row in the same
columns, without an action: one truncated line with the full path as its tooltip. Under the rows,
quietly: where the files are committed (Git enabled, see
[commit presentation](specification-create-admission-and-errors.md)).

**Uncommitted changes in a merge target.** Creating the specification is not affected. What it
affects is closing/integrating the specification into that workspace later: the Engine refuses to
integrate into a checkout with uncommitted changes (untracked files included) so as not to touch
the owner's work. The copy says exactly that in plain words and gives the action: _"This workspace
has uncommitted changes. You can still create the specification; commit or stash them before
merging into it."_ The same fact reads consistently everywhere the reason appears for a merge
target (the Merge row note, the unavailable item in the target select, the "unavailable as a
target" list, and the merge-back suggestion); there is no vague "not
available now" wording, and it stays a quiet inline note, never an alert.

**Change** starts each setting (Start from, Merge into, slug and branch name) from the **effective
default prefilled** (the listed ref of the default base, the default target workspace, the slug
derived from the name and the generated branch), so the user only adjusts it. An untouched or
default-equal value is never sent as an override (an explicit merge target would become an
immutable pin, omission follows the project); only a value that differs is. **Restore default**
restores the default and forgets the typed or picked value. A message about a value the owner has
to fix names the row action, never a switch, for example _"Choose a starting branch or use
“Restore default”."_

The optional `slug` names the Specification folder, the worktree folder and the generated branch
(`branchPattern` with `{slug}`). It is lowercase kebab-case ASCII (at most 80 characters, the
rule the Engine uses for derived slugs, shared as `deriveSpecSlug`/`specSlugProblem` in
`@nevo/specflow-contracts/specs`). The UI previews the slug live from the name until the user
edits it and validates a typed one inline; a taken slug answers `CREATE_CONFLICT` and is shown at
the field. The final branch and worktree location still belong to Engine: the UI shows only a
**preview** built from `branchPattern` and the slug, and it never promises that later integration
will succeed. The preview never shows template tokens such as `<key>`: a part that exists only once
the Specification is created (the key `{key}`, numbered at reservation, the optional random id
`{shortId}`, or the slug before there is a name) is written as a word in its own quiet style
(_feature/key-payment-limits_, with _key_ set apart) and a quiet note says what it is (_"The
specification key is assigned when it is created."_). In a sentence the same part is an ellipsis
(`feature/…-payment-limits`). The preview wraps rather than hiding its end.

**Goal** is sent as `goal`, persisted in the Create journal and written to the Specification
overview scaffold. The progress page shows it shortened (the first 160 characters, as one line of
text); the full goal stays in the overview. The scaffold marks the
section with a comment under `## Goal` telling an agent that it is the initial goal from creation
and may be refined or rewritten freely.

## Workspace names and worktree folder

Every workspace in create-options has a `name` (checkout folder; the primary checkout uses the
repository folder) and a `path`; the UI shows the name instead of a generic "Current folder" or
"Workspace" label wherever a workspace is referred to. The new-workspace summary shows the effective
`worktreesRoot` as a read-only "Worktree folder" row, with a quiet note when it does not exist yet.

## Ways to start and Create with an agent

**New specification** opens the form at once, the same from the first visit (owner, 2026-12-23; it
replaces the separate start screen). Its first line is a compact switch, **Manually** and **With an
agent**, with one sentence about the current choice. That sentence is the only place that says the agent starts the
first step. Switching keeps every entry. The browser
remembers the last way chosen with the switch and opens the next form with it; until one is chosen
it is Manually. The ways are a data-driven list (`start/entryPoints.ts`).

**Shared agent configuration (#288, owner acceptance 2026-12-06).** The Agent section uses the same
provider cards and compact Model/Effort settings as New Session and Run with agent. Their
presentation, catalogue capabilities and distinct entry policies are owned by
[Starting a Session](ui/full-session.md#starting-a-session). Create retains its initial provider/model,
omitted default effort, Runtime-owned work mode and existing submission/admission rules. Sharing the
component does not choose an archetype, alter the workflow or change Create semantics. The full-form
composition is a separate #228 acceptance boundary: the previous complete A/B mock layouts were
rejected, and are not an implementation target for #288.

- **No agent can start.** With an agent chosen, one short line under the switch names each agent and
  what stops it, then **How to fix** (the Session start screen's diagnosis panel) and **Check
  again**. The Agent section does not repeat it, and Create is blocked. Manually stays usable.
- **Manually** is the project Create form described above.
- **With an agent** is the same form with one extra **Agent** section after Workspace, with the shared agent configuration of Run with agent (a new Session; no work
  mode to choose, nothing is said to be preselected). The selected card names the work mode the
  agent's Session starts in (**Work mode: Auto**, the Runtime's `workModeFor`
  rule, as Run with agent shows it). Other agents that cannot start show their state only in their
  tiles: the availability note (with **How to fix**) appears only when the chosen agent cannot
  start (`agentCanStart`). The button reads **Create and run with agent**
  without a redundant valid-state footer note. An archetype whose first step only the
  owner can do shows "The first step is yours." with **Use Manually** beside its documents, which switches
  this form to Manually, keeps the draft and leaves the remembered way as it was; Create is blocked with the same line. Its Agent controls remain available while on the agent path.
- **The project's limit of agents at once.** The form asks the Runtime whether a new agent could
  start now (`GET /api/agent-execution/check`, the same judgement Run with agent and the start use).
  While as many agents as `sessions.maxConcurrentAgents` allows already work, the Agent section
  shows the Run with agent blocker (**As many agents as the project allows are working**, why in
  the UI's own words, the hint, the setting a maintainer changes on a secondary line, and **Check
  again**) and Create is blocked with "As many agents as the
  project allows are working. Wait until one of them stops, then check again in the Agent
  section." Nothing is created for an agent that would not start. A check that fails blocks
  nothing: the Agent section says the limit could not be checked (an info note with **Check
  again**), the start judges the limit itself, and the progress page explains a refusal.
- **Switching keeps the draft.** The other way (or Use Manually) keeps the name, goal, archetype,
  workspace and agent. Leaving Create with entries asks first.
- **Progress.** The checklist ends with **Starting the agent on <step>**. The Runtime owns the start
  ([ADR 0026, D22](../../architecture/decisions/0026-agent-step-execution.md#d22--create-can-start-the-first-step-with-an-agent-supersedes-dogfood-d5)),
  so the page says it can be left. When the agent started, its Session opens with a toast. When the
  specification files stay uncommitted (Git disabled), the page stays instead, so the note about them
  is read first, and offers **Open session** (main: the agent is already working) beside **Open
  specification**.
- **The agent did not start.** The page stays: the specification exists, the agent row reads **The
  agent did not start <step>** with an attention marker, the alert says why and how to fix it (the
  Run with agent blocker copy), and the actions are **Run with agent…** (the existing dialog, with
  the chosen agent preselected; it checks again and sends a new request) and **Open
  specification**. The Configuration list names the Agent (`agentDisplayName` with the chosen
  effort, "Claude Code · Opus 5.5 · high") and the First step.

This replaces dogfood decision D5 (the UI chaining Create and Run with agent).

## Demo mode

A Runtime started with `--demo` serves Create through the bounded in-memory
[demo creation API](../../reference/api/specification-creation-demo.md): no real Git, worktree or
provider execution. The project Runtime never receives these capabilities. The demo Create keeps the
layout rules here and the linked [admission/error](specification-create-admission-and-errors.md) and
[submission/progress](specification-create-progress.md) contracts, and adds a first Session.

The demo uses the same switch and the same agent picker, over its own catalogue. Its
Create with an agent still allocates an idle first Session instead of starting a workflow step (the
demo runs no agent), so its sentence says so.

- **Ways to start.** The switch above (Manually, With an agent); switching keeps the name,
  archetype, workspace choice and the agent.
- **Form.** Name, archetype and the workspace place as in project mode; with an agent also the
  **first Session**: the agent and model picker of Run with agent, with the work mode it starts in
  said as a sentence (the provider's default when the model runs it). The agent applies to the first
  Session only; a Specification can later have many Sessions with other agents. Provider facts
  (availability, limits) come only from a confirmed source; unknown stays unknown. No prompt is sent
  from the form: the first message is written in the opened Session.
- **Action and outcome.** The button reads **Create and open session** or **Create specification**.
  On success the user goes straight to the destination with a short toast **Specification
  created**: with an agent to the allocated Session (`/sessions/:sessionId`,
  an idle Session with an empty Composer; no Turn starts automatically), on my own to the
  Specification's Documents, opening the first editable required document when there is one. An
  unknown outcome reconciles the same operation and never sends a second Create. When the
  Specification exists but the Session could not be opened, the user lands in its Documents with a
  Session recovery notice that retries only the Session.
