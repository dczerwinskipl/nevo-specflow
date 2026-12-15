---
id: ideas.specflow-ui.overview-work-orchestration.task-scope-proposal
type: engineering
title: Task scope protection and acceptance — solution proposal
status: draft
scope: specflow
areas: [workflow, ai]
tags: [task-md, scope, agent-scope, gates, workflow-definition, permissions, breakdown]
read_when:
  - deciding whether an agent may change a Task's scope (task.md) and how a workflow grants it
  - deciding how a workflow requires a Task's scope to be prepared, and how initial content is accepted
  - planning the task-scope units of the Overview redesign after the owner accepted this proposal
summary: >
  Not pursued now, moved to issues (2026-12-11); kept as a discovery record. Proposal for owner
  acceptance, before any Engine change: two separate mechanisms for the Task
  scope. (1) Scope change is a permission, declared explicitly per workflow step, enforced at the
  agent write admission, never inferred from archetype or profile names. (2) Scope readiness is a
  workflow condition, declared as a document gate with a new content condition, plus an explicit
  "accept initial content as scope" operation. Current facts, options, recommendation, contract
  changes, what stays unchanged, tests and owner questions.
related:
  - ideas.specflow-ui.overview-work-orchestration
  - ideas.specflow-ui.overview-work-orchestration.implementation-spec
  - ideas.specflow-ui.overview-work-orchestration.task-scope
  - architecture.workflow.workflow-tasks
  - architecture.runtime.agent-step-execution
---

# Task scope protection and acceptance — solution proposal

> **Status: not pursued now — moved to issues (2026-12-11).** The owner limited the Overview
> redesign to read contracts and existing commands. This proposal is kept as a discovery record and
> prior analysis for the follow-up issues; it is not a decision.
>
> **Mechanism A was implemented in issue 360** in a narrower form (owner decision D2,
> 2026-12-11): the step annotation is `taskScope: edit` only (absent means read-only), enforced in
> the Engine's Task document write and early in the broker. The current rules are in
> `architecture.workflow.workflow-definitions-and-gates` ("Task scope") and
> `architecture.runtime.agent-step-execution` ("Scope"); the gate-consistency warning (A1 rule 6) was
> not implemented. Mechanism B is issue 361.

Profile: `nevo-agents:spec-writer`. Verified at `66bf41956`. This is a proposal for the owner's
acceptance. Nothing here is decided until the owner answers §7. The Overview redesign does not
depend on it: the implementation spec's units U6 and U7 (former B5 / U2) wait for this proposal, and
every other unit is planned without it ([implementation-spec.md](implementation-spec.md) §9).

## 1. The owner's decisions this proposal implements

- **Q3 = A, with reservations.** By default, an agent executing or reviewing a Task does not change
  that Task's scope (task.md). The task planner creates and updates scope, and the owner may change
  it deliberately. The implementer and the reviewer read it: the implementer executes, the reviewer
  gives feedback. An agent in a special step may edit scope only when configuration explicitly
  allows it. Writing results into other Task documents keeps working. No protection based on
  Markdown heading names. Existing exit gates, direct file edits and every finish, confirm and
  commit path are covered.
- **Q4 = A, modified.** Scope is prepared deliberately during breakdown, and New task lets the user
  give scope. A simple Task whose initial task.md is enough is allowed, with no forced edit and no
  filler text: initial content can be explicitly accepted as scope. Manual Task creation and the
  existing workflows are checked before any global block.
- **Binding rules (owner, 2026-12-11):**
  1. Permissions never derive from archetype or profile names. Implementer, Reviewer and Planner are
     configurable roles. The Engine enforces explicitly declared permissions and never infers an
     agent's purpose from its name.
  2. Scope change (a permission) and scope readiness (a workflow transition condition) are two
     separate problems with two separate mechanisms.

"Scope" in this proposal is the whole Task main document (`task.md`, document id `task`,
`TASK_MAIN_DOCUMENT`), never a heading inside it. "Results" are everything else an attempt writes:
other Task documents, new Task documents, agent notes, the finish proposal and its feedback.

## 2. Current facts

### 2.1 What a workflow can configure today

| Lever                                     | Where                                                            | What it decides                                                                                                                                                           |
| ----------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Work step `executors`, `archetype`        | workflow YAML; `definitions/model.ts` `SpecFlowAnnotations.work` | Who may do the step (agent, human) and which archetype an agent start uses.                                                                                               |
| Work step `produces: tasks`               | same                                                             | The step drafts Tasks. Its attempt gets `tasks.create` / `tasks.edit` / `tasks.remove` and the document writes of its own drafts (`agent/scope/scope.ts`).                |
| Work step `interaction`, `sessionGroup`   | same                                                             | Interactive or autonomous Turn; Session reuse across steps.                                                                                                               |
| Work step `entryGates` / `exitGates`      | same; `DocumentGate`                                             | A registered document of `documentType` exists in the scope (`subject` or `specification`) and has a heading per `requiredSections`. Exit gates may be limited by `when`. |
| Transition `effects`, `escalate`          | same                                                             | What a transition does.                                                                                                                                                   |
| Transition `confirmation: owner`          | same; `definitions/effect-authority.ts`                          | An agent's proposal for it waits for the owner (D17).                                                                                                                     |
| Effect authority                          | `EFFECT_AUTHORITY` (`approve-draft-tasks: owner`)                | Which effects only the owner takes. Fixed in code, not configurable.                                                                                                      |
| Archetype `providers[].permissions.allow` | `.nevo/definitions/agent-archetype/*.yaml`                       | Opaque provider tool rules, passed to the provider by the Runtime. The Engine does not interpret them and cannot enforce them.                                            |
| Gate types and scopes                     | `specflow-contracts/src/documents/workflow-definition-files.ts`  | Closed sets (`document`; `subject` / `specification`). The file says a new type is "a variant here and an Engine evaluator".                                              |

There is **no per-step document permission** today. The agent write scope is "derived from the
trusted binding of the Turn, never configured" (`scope.ts` header, D11 point 6). The binding already
carries one fact read from the pinned definition: `producesTasks`.

### 2.2 Who can write task.md today

| Writer                                            | Path                                                                            | task.md of its own Task                                                                                                                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner (UI, CLI, HTTP)                             | documents save, Task create with `document`                                     | Yes. Unchanged by this proposal.                                                                                                                  |
| Specification attempt of a `produces: tasks` step | broker `tasks.create` (with document), `documents.save` with a draft's `taskId` | Yes, for the step's own drafts only (`draftTasks`, judged by `assertAgentDraftTask`). An approved Task is not a draft: no write.                  |
| Specification attempt of another step             | —                                                                               | No: a Specification subject names no Task (`admitAgentOperation`, `task-not-in-scope`).                                                           |
| Task attempt (any step of a Task workflow)        | broker `documents.save` / `documents.classify` with its Task                    | **Yes**, task.md included (`scope.ts` `DOCUMENT_OPERATIONS`). This is the gap. The broker passes one `documentId` (`broker/dispatch.ts:330-362`). |
| Ad hoc Session Turn                               | —                                                                               | No: its scope names no Task, so a Task document write is refused.                                                                                 |
| Any agent process, by editing the file directly   | the provider's own file tools in the checkout                                   | Possible on disk. See §2.3 for where it can land.                                                                                                 |

`documents.classify` of task.md cannot change its type: the manifest requires the `task` document
to be `task.md` of type `task` (`tasks/resource/codec.ts` `taskManifestProblems`).

### 2.3 Every path by which an agent's change could become recorded or committed

| Path                                                    | Today                                                                                                                                                                                                                        | Covers a task.md change by the Task's own agent?                                 |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Broker save / classify                                  | Admitted by scope, recorded by the Engine as an attributed save.                                                                                                                                                             | **No: admitted.** Mechanism A closes it.                                         |
| Agent finish (`workflow.finish`)                        | `assertFinishAttribution` (`agent/boundary/attribution.ts:320-385`, from `boundary/index.ts:206,241`) refuses any changed file that is not the Engine's latest post-image in a managed area (`WORKFLOW_ENGINE_FILE_EDITED`). | Yes for a direct edit. An attributed broker save passes (that is the gap above). |
| Attempt commit at finish (D15) and Retry commit         | Commits the attempt's attributed paths as judged at finish.                                                                                                                                                                  | Follows the finish: nothing new.                                                 |
| Confirm / Reject (D17)                                  | The attempt commit already ran at finish. Confirm is an owner write (`agent/confirmation/confirmation.ts`), never attributed to the agent.                                                                                   | Follows the finish: nothing new.                                                 |
| Stop, interruption, unknown outcome, then Take over     | Take over commits nothing: "its documents, Task drafts and changed files stay as they are" (`agent/owner/take-over.ts`). The owner's own attempt then runs.                                                                  | A direct edit stays uncommitted; a broker save is already recorded (gap above).  |
| Continue (resume) of an interrupted attempt             | The agent goes on; its finish runs the attribution again.                                                                                                                                                                    | Yes, at that finish.                                                             |
| Next agent start (any subject)                          | The clean-baseline admission refuses foreign (not Engine-attributed) changes (`attribution.ts` ~130-210); the Overview shows it as the checkout blocker (`git.waits.runWithAgent`).                                          | A direct edit blocks every agent start until it is committed or reverted.        |
| Owner Commit panel (`checkout-git/commit.ts`, ADR 0029) | Lists each dirty file with kind `attempt`, `saved` or `outside` (`checkout-git/state.ts:321`). A direct edit of task.md is `outside`. The owner chooses what to commit.                                                      | Only by the owner's explicit choice of an `outside` file.                        |
| Owner HTTP API called by an agent process               | Not a SpecFlow guarantee under auth `none`; the owner's responsibility (owner's auth-mode rule).                                                                                                                             | Out of scope (stated assumption).                                                |

**Conclusion.** The only path by which a Task's own agent changes its task.md **without the owner's
explicit act** is the broker save. Direct edits are already refused at the agent's finish, block all
later agent starts, and can only be committed by the owner, who sees the file as changed outside
SpecFlow. No new recovery or flag mechanism is needed for direct edits (prevent, not recover).

### 2.4 Exit gates and the repository's workflows

- `document` gates check headings (`requiredSections`). They are the workflow's own conditions on
  a document's presence and shape. They are not protection, and this proposal does not use headings.
- The repository's workflows (`.nevo/definitions/workflow/task-standard.yaml`,
  `specification-standard.yaml`) declare **no** gates. This is not used as the reason for any rule:
  a project workflow can declare a `task` gate at a Task step, and §3 says what happens then.

### 2.5 Where baseline task.md comes from

`initialTaskDocument({title, summary})` (`tasks/resource/codec.ts:228-245`) is recorded with
`baselineRevision`; the content state is `baseline` while the bytes equal that revision, otherwise
`authored` (`specs/documents/content-state.ts`). Saving identical bytes keeps `baseline`. Baseline
task.md comes from: UI New task (never sends `document`); `finish --tasks-file` (no document field);
CLI or HTTP create without `--content-file` / `document`; a draft created by the planner without a
document.

## 3. Mechanism A — scope change is a declared step permission

### Options

- **A1. A per-step permission in the workflow definition (recommended).** A work step of a **Task**
  workflow may declare `taskScope: edit`. Absent means `read`. The binding gets the fact from the
  pinned definition, exactly as `producesTasks` today, and `admitAgentOperation` refuses
  `documents.save` and `documents.classify` of the Task's main document unless the step declares
  `edit`. The decision is the step's, which is what the scope is for in that step; whoever is
  configured to run the step gets it.
- **A2. A permission on the archetype.** Rejected. The same archetype can serve several steps, the
  permission belongs to what the step is for, and archetype `permissions.allow` today are provider
  tool rules the Engine cannot enforce. It would also invite reading purpose from the archetype.
- **A3. One fixed Engine rule, no configuration.** Rejected by the owner ("SpecFlow is a
  configurable workflow engine").
- **A4. A general per-step document write list** (for example `writes: [documentTypes]`).
  Rejected as speculative: the only known need is the scope document.

### Rules (A1)

1. A Task attempt may save or classify its Task's main document only when its step declares
   `taskScope: edit`. Otherwise `AGENT_SCOPE_REFUSED` with the new reason `task-scope-read-only`.
   The message says that task.md is the Task's scope, read-only in this step, and that results go
   to another Task document (`documents.create` / `documents.save`) or an agent note (`notes.add`).
2. Every other write of the attempt is unchanged: other Task documents, new documents, notes and
   the finish.
3. The `produces: tasks` step keeps writing its own drafts' task.md. That right comes from the
   existing explicit `produces: tasks` annotation, not from a name, and is unchanged (question P2).
4. The owner's writes are unchanged. Ad hoc Turns remain unable to write Task documents.
5. A `taskScope` annotation on a step of a Specification workflow is a definition error (it has no
   Task subject). It changes the definition revision only where declared, like gates.
6. **Gate consistency (definition validation).** A Task step whose exit gate names
   `documentType: task` with `scope: subject` and `requiredSections`, while the step does not declare
   `taskScope: edit` and accepts an agent executor, gets a definition **warning** in the definition
   check: "the agent cannot change task.md in this step; this gate can only be met by content that
   exists before the step, or by a person". It is a warning, not an error, because the gate may be
   meant to check content prepared earlier.
7. **Direct edits:** no new mechanism (§2.3). The brief states the rule, the finish refuses a direct
   edit, later agent starts are blocked, and only the owner can commit it.

## 4. Mechanism B — scope readiness is a workflow condition

### Options

- **B1. A content condition on the existing document gate (recommended).** `DocumentGate` gains an
  optional `content: authored`: the document must not be in the `baseline` content state. Together
  with the new gate scope `drafts` (below), a workflow can require at breakdown that every Task it
  drafts has a prepared scope, and a Task workflow can, if a project wants it, require it before a
  step starts (`scope: subject`). It uses the existing gate evaluation, refusals, projection facts
  and the `entry-gate-unsatisfied` attention. Nothing is enforced unless a workflow declares it.
- **B2. A hard-coded refusal at the finish of a `produces: tasks` step** (the earlier spec's R5).
  Rejected: a global Engine rule the workflow cannot turn off, and it ignores "accept initial
  content".
- **B3. Refuse any Task's first start while task.md is baseline.** Rejected: blocks quick manual
  Tasks, which the owner allowed.

### Rules (B1)

1. `content: authored` on a `document` gate: satisfied when every registered document of
   `documentType` in the gate's scope is `authored` (an accepted baseline counts as authored, see 4).
   Without `content`, gates behave as today.
2. New gate scope `drafts`, valid only in an **exit gate of a `produces: tasks` step**: judged on
   each Task the attempt keeps as its draft. Elsewhere it is a definition error. The refusal names the
   Tasks that do not satisfy it.
3. Gates bind every finish of the step, agent and owner alike, as today. An owner finishing a
   breakdown by hand with `finish --tasks-file` meets the gate by writing or accepting each draft's
   scope first.
4. **Accept initial content as scope.** A new documents operation, "accept initial content"
   (`acceptInitialContent`): on a registered document whose content state is `baseline`, it removes
   the entry's `baselineRevision` in one Engine change, so the state becomes `authored` with the same
   bytes. It is idempotent on an authored document. It is not a save: no content changes.
   - The owner: UI "Use as scope" on the Task scope row while it says "Initial content only", CLI
     `specs documents accept-initial --task <id> --document task`, and HTTP.
   - An agent: through the broker, admitted **exactly like `documents.save` of the same document**
     (Mechanism A decides). So the planner may accept a simple draft's task.md during breakdown, and
     an executing agent may not.
5. **New task:** the dialog's optional "Task scope" markdown field is sent as `document` (already in
   `CreateTaskInputSchema`). Empty: not sent, the Task gets baseline task.md and the scope row says
   "Initial content only" with Edit and Use as scope. No forced text.
6. **Which repository workflows declare the gate** is an owner question (P3). Recommendation:
   `specification-standard` declares an exit gate on `breakdown` for `when: [proposed]`, `type:
document`, `documentType: task`, `scope: drafts`, `content: authored`. `task-standard` declares
   none, so manual Tasks are never blocked.

## 5. Contract changes (only on acceptance)

| Contract                                                          | Change                                                                                                                                                                                                                             |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workflow definition file schema (`workflow-definition-files.ts`)  | Work step `taskScope?: 'read' \| 'edit'`; document gate `content?: 'authored'`; gate scope `drafts`.                                                                                                                               |
| `SpecFlowAnnotations.work` (`definitions/model.ts`), kinds, rules | The same fields; `drafts` and `taskScope` validity rules; the gate-consistency warning.                                                                                                                                            |
| Agent scope (`agent/scope/scope.ts`)                              | Binding fact `taskScopeEditable`; refusal reason `task-scope-read-only`; the `documentId` reaches admission.                                                                                                                       |
| Broker (`broker/dispatch.ts`)                                     | Passes the target document id to admission; new broker operation for "accept initial content".                                                                                                                                     |
| Documents operation and routes, CLI                               | `acceptInitialContent`; HTTP route; `specs documents accept-initial`.                                                                                                                                                              |
| Gate evaluation and projection                                    | `content` condition; `drafts` scope with the failing Task ids in the refusal and the gate facts.                                                                                                                                   |
| Brief (`agent-execution/brief/render.ts`)                         | The `task` section says whether task.md is read-only or editable in this step.                                                                                                                                                     |
| `.nevo/definitions/workflow/specification-standard.yaml`          | The breakdown exit gate, if P3 = yes. The definition revision changes; runs pin their revision, as today.                                                                                                                          |
| Docs                                                              | `architecture.workflow.workflow-tasks`, `architecture.runtime.agent-step-execution`, ADR 0026 scope note, the workflow definition reference, CLI reference. One ADR for "task scope: declared permission and readiness condition". |

## 6. What stays unchanged

- The owner's edits of task.md and of every Task document.
- `produces: tasks` drafting, including writing and revising its drafts' task.md.
- Results: other Task documents, new documents, notes, finish feedback, for every Task attempt.
- Finish attribution, attempt commit, Retry commit, Confirm and Reject, Take over, the Commit panel
  and the clean-baseline start admission.
- Existing gate semantics (`requiredSections` is still headings, and only a workflow condition).
- Task creation inputs and the CLI's `--content-file`.
- Workflows that declare neither `taskScope` nor `content`: only rule A1 applies to them (task.md
  becomes read-only for their Task attempts). This is the owner's Q3 default.

## 7. Owner questions

Each question is self-contained.

- **P1. Scope change permission.** Is the permission a work-step annotation of Task workflows,
  `taskScope: read | edit`, default `read`, enforced at the agent write admission (A1)? Alternatives
  rejected above: on the archetype (A2), fixed rule (A3), general write list (A4).
  **Recommendation: yes, A1.**
- **P2. The planner's right to write drafts' scope.** Does it stay implied by the explicit
  `produces: tasks` annotation (as today), or must a `produces: tasks` step also declare a scope
  permission? **Recommendation: stays implied**, because producing a Task means writing its scope,
  and the annotation is explicit configuration, not a name.
- **P3. Scope readiness.** Is readiness a gate condition (`content: authored`, new scope `drafts`),
  and does the repository's `specification-standard` declare it on breakdown's `proposed`
  transition, with `task-standard` declaring nothing? **Recommendation: yes to both.**
- **P4. Accepting initial content.** Is acceptance recorded by removing the baseline marker (the
  document becomes "authored" with the same bytes, so the Task scope row stops saying "Initial
  content only"), available to the owner and to agents allowed to change that scope? The
  alternative is a separate "accepted" flag that keeps the initial-content fact visible.
  **Recommendation: remove the baseline marker** (one state, no new field).
- **P5. Direct edits.** Do you accept that no new mechanism is added for direct file edits, because
  they are refused at the agent's finish, block every later agent start, and can only be committed
  by you from the Commit panel, where task.md shows as changed outside SpecFlow?
  **Recommendation: yes.**

## 8. Tests (after acceptance)

Linux-first, small fixtures, no e2e.

- **Scope (pure):** Task attempt refused save and classify of task.md without `taskScope: edit`;
  admitted with it; other Task documents, new documents and notes admitted either way; planner
  drafts unchanged; ad hoc unchanged.
- **Broker dispatch:** the document id reaches admission; refusal code and message.
- **Definitions:** `taskScope` on a Specification workflow refused; `drafts` outside a
  `produces: tasks` exit gate refused; the gate-consistency warning; revisions unchanged when the
  fields are absent.
- **Gates:** `content: authored` with `subject` and `drafts`; baseline fails, authored and accepted
  pass; the refusal names the failing Tasks; owner `finish --tasks-file` refused until each draft is
  written or accepted.
- **Accept initial content:** baseline → authored with unchanged bytes; idempotent; owner route and
  CLI; broker admission follows Mechanism A.
- **Brief:** the read-only and editable wordings.
- **UI:** the New task field (sent; empty not sent); "Use as scope" on the Task scope row.
