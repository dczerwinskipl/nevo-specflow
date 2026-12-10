---
id: ideas.specflow-ui.overview-work-orchestration.task-scope
type: engineering
title: Task scope authority — summary vs task.md analysis
status: draft
scope: specflow
areas: [ui, workflow, ai]
tags: [tasks, task-md, brief, overview]
read_when:
  - deciding whether task.md or the task summary holds a Task's scope
summary: >
  Facts on how the agent brief, initial task.md generation and editing paths
  treat the task summary and task.md, with risks and owner questions.
---

# Task scope: `task.md` vs `task.yaml` summary — facts and consequences

Profile: `nevo-agents:spec-writer` (analysis only; no repo change). Worktree
`bridge-cse_013RK7eL6hn7yFakM2jkgAGq`, branch `docs/overview-work-orchestration-idea` (92b423c60).
Paths are repo-relative; dogfood evidence read from `origin/feature/nevo-{1,2,3}-*`.

Owner direction under review (not final): `task.md` = real scope (Scope, Acceptance criteria, Out of
scope…); `summary` = one line for lists/previews; no automatic sync; no migration without agreement;
Task screen = title, type, summary, expandable **Task scope / Zakres zadania** rendering `task.md` with
a pencil (edit).

## TL;DR

- The direction is **already the stated intent** in UI copy (`i18n/locales/en.json:2422`: "One or two
  sentences for the task list. The task document (task.md) holds the detail.") and is **already the
  practice** in all dogfood Specifications: nevo-1 (12 Tasks), nevo-2 (12), nevo-3 (8) have one-line
  summaries (~95–260 bytes) and a structured `task.md` (1.1–6.4 KB, Goal/Scope/Out/Verification/Planning
  notes). The premise "nevo-1 requirements live only in summary" is **not true** on those branches.
- What does **not** match the direction is the **agent brief**: it inlines `summary` as text, but
  `task.md` only as a path reference, and only when the Task's context list contains it. An explicit
  context list may omit `task.md` (nevo-1 does), and nothing in the brief says "task.md is your scope".
- Nothing would be lost by the UI change for existing dogfood Tasks. The real risks are silent
  divergence (summary edited later, never reaches `task.md`) and the brief not guaranteeing `task.md`.

## 1. What the agent brief contains for a Task step today

Brief composition: `packages/specflow-runtime/src/features/agent-execution/brief/render.ts:941-1129`
(section order `:71-100`). Context: Engine `workflow/agent/context/gather.ts`, `engine-source.ts`,
step context `workflow/operations/step-context.ts:125-131`.

| Brief section                                            | What it carries for a Task                                                                                                                                                    | Inline text or reference | Code                                                                                                              |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `purpose`, `step-instructions`                           | step purpose / instructions of the Task workflow                                                                                                                              | inline                   | render.ts:950-961                                                                                                 |
| `archetype`, `role`                                      | archetype title + instructions; profile file (path, size, sha256, "read and follow")                                                                                          | inline / reference       | render.ts:963-981                                                                                                 |
| `task`                                                   | `Task: <title> (type <type>)`, **`task.summary`** (untrusted fence, budget 4000 = summary max), **type instructions**                                                         | **inline**               | render.ts:999-1008; step-context.ts:125-131; `TASK_SUMMARY_MAX_LENGTH=4000` contracts `task-resource-files.ts:31` |
| `dependencies`, `handoff`, `previous-attempt`            | dependency facts, previous step's hand-off and feedback                                                                                                                       | inline (budgeted)        | render.ts:1010-1017                                                                                               |
| `task-context`                                           | effective context entries (`task-document`, spec/project document, section, path, instructions) with path, lines, bytes, sha256 — "References only: read each file yourself." | **reference**            | render.ts:1019-1029; render.ts:270-292                                                                            |
| `documents`                                              | every registered Spec document **and** every Task document (incl. `task.md`) with path, revision, "template content only" when baseline                                       | **reference**            | render.ts:1031-1042; engine-source.ts:78-109                                                                      |
| `notes`, repo instructions, operations, finishing, rules | generic                                                                                                                                                                       | inline                   | render.ts:1084-1126                                                                                               |

Facts that matter for the decision:

- **`task.md` content is never inlined.** It reaches the agent only as (a) the first entry of the
  **default** context (`task-policy.ts:55-89`: `task.md`, other Task documents, Spec overview, all
  required) and (b) a row in `## Documents`.
- **An explicit context list may leave `task.md` out.** The Engine does not require it
  (`task-policy.ts:43-53` uses the list as is); the UI only labels it "Always first" when it happens to be
  entry 0 (`ui/.../context/contextModel.ts:57`, `contextPresentation.ts:88-90`). Dogfood example:
  nevo-1 `adhoc-brief-render/task.yaml` context = backend, architecture, ux, project doc — **no
  `task.md`**. That agent got the summary inline and `task.md` only as a Documents row.
- The brief never names `task.md` as the scope (no occurrence of `task.md` in `brief/*.ts`).
- `task.md` sections can be **exit gates** of Task steps ("Add the Verification section to task.md to
  finish", `docs/product/specflow/ui/workflow-execution.md:141-144`), so the workflow already treats
  `task.md` as authoritative for completion.
- Specification steps (breakdown, breakdown-review) get `existingTasks` with `summary` in the JSON
  context (`step-context.ts:140-150`, `workflow-tasks.md:242-245`), but the rendered `## Tasks` list shows
  only id/type/title/status/deps (render.ts:1062-1080) plus "Each Task's documents are in its folder".
- Docs: ADR 0024 §8 "Task documents are edited through the Documents capability"
  (`0024-tasks-are-resources.md:64-66`) and "Context resolution for agents and path hints remain open"
  (`:93-94`); `workflow-tasks.md:242-251` (step context lists task type instructions etc.);
  `agent-step-execution.md` "Scope > Incremental brief" (context-changed brief).
- Mock inaccuracy: the branch's mock copy says "task.md is what the agent reads first"
  (`ui/src/mocks/overview-work-orchestration/copy.stories-support.ts:59`, fixtures `:1434`). Today the
  agent **reads the summary first (inline)**; `task.md` is first only in the default context.

## 2. How the initial `task.md` is generated

One generator: `initialTaskDocument({title, summary})` → `# <title>\n\n<summary>\n`
(`packages/specflow-engine/src/tasks/resource/codec.ts:228-234`), recorded as **baseline**
(`generatedTaskMainDocument`, `:236-245`) so the UI shows "Initial content only" until edited.

| Path                                                  | `task.md` first text                                                                                                                 | Can carry real scope? | Code                                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------- | ---------------------------------------------------------------------------------------- |
| UI **New task** (dialog)                              | generated from title + summary (dialog never sends `document`)                                                                       | only via summary      | `ui/.../NewTaskDialog.tsx:82-89`; `task-resource.ts:367-381`                             |
| CLI/HTTP `tasks create` (owner)                       | `--content-file`/`--stdin` → authored text; else generated                                                                           | **yes**               | `task-resource.ts:83,367-381`; CLI ref `specflow-specification-commands.md:259,350-351`  |
| Breakdown agent `tasks create` during the attempt     | same; `--content-file` allowed (scope `tasks.create`)                                                                                | **yes**               | `agent-commands.ts:192-198`; `scope.ts:104-110`                                          |
| Breakdown agent saves `task.md` of its own drafts     | `specs documents save … --task <id>` (draftTasks scope)                                                                              | **yes**               | `scope.ts:188-196`; brief `render.ts:1120-1124`                                          |
| Breakdown **finish** `--tasks-file` (`input.tasks[]`) | entry is `{id,title,summary?,type,dependsOn?}` — **no document field**; new draft → generated; revised draft **keeps** its `task.md` | only via summary      | `workflow/tasks/tasks.ts:265-284`; `working-set.ts:136-138`; `workflow-tasks.md:110-121` |

- The brief's finish help calls summary "optionally `summary` (one line)" (`render.ts:347-352`), but the
  Engine accepts up to 4000 characters, and there is **no** brief/profile instruction to write `task.md`.
  The task-planner profile only says "use the repository's actual task schema" and lists the handoff
  content (goal, scope, acceptance, verification) without naming `task.md`
  (`.nevo/agents/instructions/task-decomposition.md:36-48`). Dogfood agents wrote `task.md` anyway.
- Task-step agents (implement/review) may also **save their own `task.md`** (`DOCUMENT_OPERATIONS` on
  the attempt's Task, `scope.ts:104-110`) — the scope document is writable by the executing agent.

## 3. Editing paths today and who may edit when

| Path                                                                              | Changes                                                      | Who                                                                 | When refused                                                                                                                                                                                                                                                   | Code / docs                                                                                      |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Edit details** dialog (header ⋯)                                                | title, summary (`null` clears)                               | owner                                                               | Spec run ended (`specification-ended`), Task cancelled, Task run terminal (`ended`), a Task document change pending (`task-document-change`); stale `expectedRevision` → conflict alert (Copy my changes / Load latest). **Allowed during an active attempt.** | `task-authoring.ts:204-214`; `EditTaskDetailsDialog.tsx:76-108`; `workflow-execution.md:292-295` |
| `tasks edit` CLI/HTTP                                                             | title, summary, context, deps (deps only before first start) | owner; breakdown agent for its own drafts                           | as above                                                                                                                                                                                                                                                       | `task-resource.ts:111-128,428+`; `workflow-tasks.md:75-86`                                       |
| **`task.md` as a document** (Secondary editor tab; `specs documents save --task`) | full text                                                    | owner; Task-step agent of that Task; breakdown agent for its drafts | archived Spec (`admission.ts:102`); an agent Turn holding the checkout write claim → `busy-agent-turn` (`claim-source.ts:33-60`); revision conflict; Rename/Delete not offered for `task.md` (`workflow-execution.md:241-243`)                                 | ADR 0024 §8; D03 mutual exclusion (`task-document-guard.ts:20-49`, `execution-state.ts:75-85`)   |
| Breakdown finish (`tasks[]`)                                                      | title, summary, type, deps of **owned drafts** only          | breakdown step                                                      | entry naming a non-owned Task rejects the whole finish                                                                                                                                                                                                         | `workflow-tasks.md:116-139`                                                                      |

Pending-save rules (D03): while a `task.md` change is uncommitted, the store refuses any write to that
Task folder (`WORKFLOW_TASK_BUSY`): Edit details, remove, status decisions and a breakdown revising the
draft are `unavailable: task-document-change`. Conversely a document change waits for a pending store
change of the Task. #259 protection (pending saves protected independent of kind) applies to `task.md`
like any document. No path keeps summary and `task.md` in sync: `editTask` never touches `task.md`; a
revised draft keeps its `task.md` (`tasks.ts:281-283`).

## 4. Consequences for existing Tasks

Measured (`git show` of each `task.yaml`/`task.md`):

| Spec                                       | Tasks | summary bytes      | `task.md`                                                      | Note                                                              |
| ------------------------------------------ | ----- | ------------------ | -------------------------------------------------------------- | ----------------------------------------------------------------- |
| nevo-1 agent-workflow-entry-points         | 12    | 102–257 (one line) | 1.1–3.2 KB, 4×`##` (Goal, Scope, Verification, Planning notes) | explicit context lists **without `task.md`**                      |
| nevo-2 converge-demo-and-project-http-apis | 12    | 95–234             | 1.2–6.4 KB, 2–5×`##`                                           | one owner-created Task (baselineRevision present, content edited) |
| nevo-3 docs-search-relevance-cutoff        | 8     | 113–143            | 1.5–3.5 KB, 3×`##`                                             |                                                                   |

- **Dogfood: nothing is lost or hidden** by summary-as-one-liner + `task.md`-as-scope; the change
  actually surfaces the scope that today sits behind a document row.
- **Where something could be hidden:**
  1. A Task whose summary is long and `task.md` is still the generated baseline: harmless —
     baseline `task.md` contains the summary verbatim, so the scope panel shows it.
  2. A Task whose summary was **edited after creation** (Edit details, `tasks edit`, breakdown revising
     a draft): `task.md` keeps the old text. If the UI clamps summary to one line, the newer detail is
     visible only by truncation/tooltip — yet the agent still receives it inline. Two sources, one hidden.
  3. A Task whose explicit context omits `task.md` (nevo-1 pattern): the UI would present `task.md` as
     _the_ scope while the agent brief does not list it as context (only under Documents).
  4. Demo/Storybook fixtures may have long summaries; check before clamping (not measured).
- **Safe path (options, none decided):**
  - **A. UI only:** summary rendered as-is (no hard clamp; at most a line-clamp with "Show more"), Task
    scope panel renders `task.md` (with "Initial content only" state for baseline), pencil opens the
    existing Secondary editor. Zero data risk.
  - **B. Brief:** name `task.md` as the Task's scope in the `task` section (path + revision, maybe
    "read it first") regardless of the context list; optionally keep summary inline as the one-liner.
    Enforce, not just prose: e.g. Engine always prepends `task.md` to the effective context (or refuses
    an explicit list without it) — `enforceable-invariants` applies, since "the agent works from task.md"
    is machine-checkable.
  - **C. Breakdown contract:** brief finish help + task-planner profile say "summary = one line; write
    scope to `task.md` (`tasks create --content-file` or `specs documents save --task`)"; optionally a
    `tasks[].document` field in the finish input; optionally a lower summary limit (needs a decision:
    existing data ≤260 B so 300–500 would be safe for dogfood, but 4000 is the current contract).
  - **D. Optional one-time owner-triggered copy** (per Task, "Move summary into Task scope") only for
    Tasks where summary is long and `task.md` is baseline/does not contain it. Not needed for dogfood;
    not proposed as decided.

## 5. Implied slices and out of scope

| Slice                 | Surface                                                                                                                                                                                                                      | Contents                                                                                                                                                                                                    | Needed for the direction?        |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| S1 Task screen        | UI                                                                                                                                                                                                                           | summary one-liner under type; expandable **Task scope** rendering `task.md` (baseline/missing/needed-to-finish states, pencil → Secondary editor, refusal when busy); remove duplication with Documents row | yes                              |
| S2 Brief              | Runtime brief (+ Engine context if enforced)                                                                                                                                                                                 | name `task.md` as scope in `task` section; decide guarantee in context                                                                                                                                      | yes (else UI and agent disagree) |
| S3 Breakdown contract | brief finish help, `.nevo/agents/instructions/task-decomposition.md`, optional finish schema                                                                                                                                 | one-line summary + scope in `task.md`                                                                                                                                                                       | recommended                      |
| S4 Docs               | `workflow-tasks.md` (manifest table: summary role), ADR 0024 consequence (closes part of "context resolution remains open"), `workflow-execution.md` Full Task, `specification-tasks.md` if rows show summary, mock copy fix | yes, same PR as the behaviour                                                                                                                                                                               |
| Out of scope          | automatic sync summary↔`task.md`; bulk migration; changing `initialTaskDocument`; summary on Task list rows; Task type/workflow changes; exit-gate changes                                                                   |                                                                                                                                                                                                             |

Per memory rules (one PR per feature, finish don't split): S1+S2+S4 belong in one PR; S3 can ride along
(it is prompt/profile text) unless the finish-schema field is chosen.

## Fields → current role → proposed role

| Field                 | Current role (fact)                                                                                                                                                  | Proposed role                                                                 |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `task.yaml` `title`   | heading, lists, brief header, first line of generated `task.md`                                                                                                      | unchanged                                                                     |
| `task.yaml` `summary` | ≤4000 chars; shown under title on Full Task; **inlined in every Task-step brief**; in Spec steps' `existingTasks` JSON; seeds generated `task.md`                    | one line for lists/previews/header; brief may keep it as a one-liner label    |
| `task.yaml` `type`    | immutable; selects workflow; type instructions inlined in brief                                                                                                      | unchanged                                                                     |
| `task.yaml` `context` | default (task.md first) or explicit list (may omit task.md) → brief references                                                                                       | unchanged, but `task.md` guaranteed (option B)                                |
| `task.md`             | required document; generated baseline or authored; referenced (not inlined) in brief; may be exit-gated; editable by owner, Task agent, breakdown agent (own drafts) | **the Task scope**: rendered as "Task scope", named by the brief as the scope |
| other Task documents  | listed in Documents; in default context                                                                                                                              | unchanged                                                                     |

## Risks

1. UI says `task.md` is the scope while the brief still treats summary as the only inline description →
   agent and owner work from different texts (high; fix with S2).
2. Explicit context without `task.md` (already in dogfood) → agent may not read the scope (medium).
3. Silent divergence after summary edits; no sync by design → needs visible wording ("Summary is a
   short label; scope is below") rather than code (low/medium).
4. Executing agent can rewrite `task.md` mid-run (scope change by implementer) — already true; the scope
   panel makes it visible; may deserve a review note (low; owner call).
5. Clamping summary hides content of manual Tasks with long summaries (low; avoid hard clamp).

## Open questions for the owner (each self-contained)

1. **Brief:** should the Task-step brief name `task.md` explicitly as the Task's scope?
   Options: (a) yes, name path+revision in the `task` section, summary stays inline as one line;
   (b) inline `task.md` text (budget!); (c) leave as is. **Recommendation: (a).**
2. **Guarantee `task.md` in context:** (a) Engine always puts `task.md` first in the effective context
   (explicit lists cannot drop it); (b) refuse an explicit list without it; (c) only the brief mention
   from Q1. **Recommendation: (a)** — enforceable, no refusal for existing nevo-1 lists.
3. **Breakdown contract:** (a) prompt/profile text only (summary one line, scope via `--content-file`);
   (b) plus a `document` field in finish `tasks[]`; (c) nothing. **Recommendation: (a)**; (b) only if
   finish-only breakdowns are common.
4. **Summary length limit:** keep 4000, or lower (e.g. 300) for new writes? **Recommendation: keep 4000
   for now, guide via copy and brief**; revisit after dogfood (pre-production, no compat ceremony, but
   lowering refuses edits of any existing long summary).
5. **Long-summary Tasks:** show summary fully with "Show more", or clamp hard? **Recommendation: line
   clamp with Show more, never truncate silently.**
6. **One-time copy:** offer a per-Task owner action "Move summary into Task scope" when summary is long
   and `task.md` is baseline? Options: (a) no (dogfood does not need it); (b) per-Task action;
   (c) bulk. **Recommendation: (a)**, revisit if a real case appears.
7. **Task scope vs Documents row:** keep `task.md` also as the first Documents row, or show only the
   scope panel? **Recommendation: keep the row** (states, editor tab), scope panel is the reading view.
