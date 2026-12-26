---
id: architecture.workflow.workflow-definitions-and-gates
type: architecture
title: Workflow definitions, executors and gates
status: current
scope: specflow
areas: [workflow, runtime]
read_when:
  - editing workflow YAML, task types or agent archetypes
  - modifying entry/exit gates (document, drafts, notes) or actor attribution
  - investigating Task completion blockers, exit-gate refusal or finish retries
summary: >-
  Task completion blockers from exit gates and executor admission, authoritative finish checks and
  idempotent retries; versioned project workflow definitions and entry-gate refusal semantics.
related:
  - architecture.workflow.workflow-kernel
  - architecture.workflow.workflow-runs-and-handoffs
  - architecture.workflow.workflow-tasks
  - architecture.workflow.workflow-continuation-and-attention
  - adr.0017-definitions-as-project-data
  - architecture.workflow.workflow-agent-attempts
---

# Workflow definitions and gates

## Definitions (project data, ADR 0017)

Each kind of definition is a directory under `.nevo/definitions/`. The product ships seeds of each kind
in `packages/specflow-engine/definitions/`.

| Kind                      | Holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workflow`                | `subject: specification \| task`, `entryStep`, `steps[]`, `returns[]`, optional `findingSignals` and, in a Specification workflow, `openNotesAtCompletion`. A step is `work` (fields `executors: [agent, human]` (one or both), `archetype`, `interaction`, optional `sessionGroup` (ADR 0030), optional `produces: tasks`, in a Task workflow optional `taskScope: edit` (see "Task scope"), `entryGates`, `exitGates`; see "Gates") or `wait-for-tasks`. A transition has `result?`, `to: {step} \| {terminal}`, `continuation: auto \| owner-action`, `feedback`, `effects`, `confirmation: owner`, in a Task workflow `escalate` (with optional `work: { delegated: [...] }`, see "Delegated work of a suspension"), and on a wait step `on`.                     |
| `agent-archetype`         | Who works on a step: an optional agent `profile` (the repository-relative path of the profile's instructions file; refused at load when absolute, with a `..`, `.` or empty segment, a backslash, a `:` or glob characters, and resolved in the attempt's checkout at every agent start and Continue, where a missing file refuses the Turn), `instructions`, `sessionPolicy: any \| own \| fresh` (default `any`; ADR 0030), `preferredProvider`, `webAccess` (`false` takes the web from the agent; without it the project decides), and `providers[]` with an optional `model`, `effort` and `permissions.allow` (the provider allowlist of an agent step Turn, opaque to the Engine) each. An entry without a model means "known provider, model not chosen yet". |
| `task-type`               | What a Task is (`description`, `useWhen`, `instructions`) and the Task `workflow` it runs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `specification-archetype` | Gains an optional `execution: {workflow, taskTypes?}`. `taskTypes` defaults to `['*']`, meaning every task type is allowed. Resolved when execution starts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

### Shipped workflows

The seeds are examples that a project edits, replaces or deletes. For a Task there are `task-standard` and `task-ui`; for a
Specification:

| Workflow                        | Used by                              | Steps                                                                                                                                   |
| ------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `specification-standard`        | `minimal`, `feature`, `architecture` | requirements, Specification, solution, breakdown and its review, waiting for Tasks, acceptance                                          |
| `specification-visual-identity` | `visual-identity`                    | the design steps, acceptance; no Tasks                                                                                                  |
| `specification-new-product`     | `new-product`                        | the design steps, screens of the product and their review, behaviour, solution, breakdown and its review, waiting for Tasks, acceptance |

The **design steps** are the same in both workflows, except how `look-review` goes on, so that a project can copy them into
one of its own:

| Step          | Role                                | Leaves behind (exit gates)                                                           | Goes on                                                                                                                 |
| ------------- | ----------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `brief`       | `design-director`                   | `overview` and `research` (Sources, Findings), both past their initial content       | `directions`                                                                                                            |
| `directions`  | `design-director`                   | a `mockup`; `visual-identity` with Direction and Rejected directions                 | `screens`, after the owner confirms the direction                                                                       |
| `screens`     | `design-director`                   | a `mockup`; `visual-identity` also with Rules, Screen patterns and Reference screens | `look-review`                                                                                                           |
| `look-review` | `reviewer`, in a Session of its own | the verdict with its findings                                                        | `product-screens`, after the owner confirms the look, or `acceptance`, where the owner accepts it; or back to `screens` |

- In `specification-visual-identity` the human step `acceptance` is the owner's decision about the look, so `look-review` asks for no confirmation; the return "Back to the screens" is the way back. In `specification-new-product` the owner confirms the result of the review; a rejection makes `look-review` ready again, and the reviewer returns the work with the owner's words.
- `product-screens` leaves a `mockup` and `ux` (Flows, Screens and states, Copy); its `screens-review` again ends with the owner's confirmation.
- `behaviour` (role `spec-writer`) leaves `behaviour`: Scenarios, Rules, Permissions, Background processes, Edge cases and Acceptance scenarios. The template has no headings for permissions and background processes, so the gate shows that both were thought of. Its result `described` waits for the owner's confirmation, because no later step shows the owner the rules. Its result `screens-change` needs no gate and goes back to `product-screens` with feedback; the changed screens then pass `screens-review` again.
- `solution` leaves `architecture` (Chosen structure). `breakdown` gives the Tasks of screens the type `ui-implementation` and names their mockups, `ux`, `behaviour`, `visual-identity`, `architecture`, `overview` and, when the screen uses its contracts, `backend` as required context entries (`spec-doc:<document-id>`); `breakdown-review` checks both.
- A `document` gate needs one document of its type. It cannot ask for a number of mockups or for a new one in this step, so how many screens a step owes is in its instructions and is checked by the review.
- **Which mockups count.** "Flows" of `ux.md` names the mockup documents of every way through the product, and "Reference screens" of `visual-identity.md` those of the look. A mockup that neither names is not a contract, also when it satisfies a gate. A mockup that only shows a look may be an image; the screen with the main action and every way through the product are interactive HTML, and a review returns the work when they are not. The instructions of the steps and of the type `mockup` say this; no gate does.
- What a review of the look checks, and in which order, with the signs of a template look, is in the `instructions` of the review steps; the `reviewer` role stays general.
- The brief shows a text of a definition up to 4000 characters ([agent step execution](../runtime/agent-step-execution.md)). The shipped instructions stay within it, so an agent reads them whole.

### Compilation and references

A workflow and a Specification archetype are separate definitions. The archetype only refers to a
workflow. The adapter compiles a workflow file into a core definition (`definitions/model.ts`): a
`wait-for-tasks` step becomes a neutral `wait` step whose transitions are selected by the trigger
names `tasks-finished` and `task-escalated`; `archetype`, `interaction`, `produces`, `taskScope`, `effects`,
`session`, `escalate` and gates become SpecFlow annotations that the core carries without
interpreting. Definitions, runs and the journal have one strict format: a record in an older shape
fails closed with `WORKFLOW_STATE_CORRUPT`, and nothing reads or migrates it.

### Non-cascading definitions

**No cascade.** A broken definition never takes the definitions that refer to it down:

- A workflow does not check the agent archetypes of its steps. They are resolved when a step is
  continued, and a missing or invalid one gives the attention reason `archetype-missing`. The only
  archetype fact a workflow reads at load is a valid one's `sessionPolicy` (for the session group
  rules below); a missing or invalid archetype is not a problem of the workflow.
- A Specification archetype does not check its execution binding, so its document templates keep
  working. `startSpecificationExecution` resolves the binding (`resolveSpecificationExecution`). It
  fails with `WORKFLOW_NOT_CONFIGURED` when the workflow is missing or does not drive a Specification,
  or when a named task type is missing. Surfaces can call the same function to show the problem
  earlier.
- The references stay declared, so installing a workflow still installs its archetypes, and installing
  a Specification archetype installs its workflow and task types.

A task type still requires its workflow to load, because a Task cannot exist without one.

### Whole-workflow validation

Validate each workflow at load. Reject the complete invalid workflow, not the rest of the catalogue.

- **Graph:** unique IDs, all targets present; each step has one unconditional transition or distinct result labels.
- **Executors:** agent-capable steps name an archetype; human-only steps do not. A `sessionGroup` is allowed on agent-capable steps only, never on a step whose archetype is `fresh`, and a group that holds a step of an `own` archetype holds no step of another archetype (ADR 0030). A transition naming `session` is invalid. `confirmation: owner` is allowed on work-step transitions only.
- **Kind:** only Specification workflows produce or wait for Tasks or apply Task effects. Only Task workflows may escalate; escalation requires `feedback: required` and a step target, and on a work step a `result` (a finish takes an escalation only when it names that result, see "Finish without a result"). Only an escalating transition of a work step may declare `work`: it lets the agent's suspension commit its unfinished work at once instead of waiting for the owner's Confirm. Only a work step of a Task workflow may declare `taskScope`. Only a transition of a work step that has a `result` and does not escalate may declare `verdict`.
- **Wait steps:** entered only by Engine, never as an entry/return target. Transitions select Task events (`on: tasks-finished | task-escalated`), not results. Missing `on` means `tasks-finished` for legacy definitions. Require exactly one `tasks-finished` without required feedback; allow at most one `task-escalated`, with required feedback and a work-step target. No Session reuse, result or wait-to-wait transition.
- **Titles:** nonblank single-line titles for workflows, steps, transitions and returns. Projection carries stable ID plus `title`, `firstStepTitle`, `targetTitle` or `stepTitle` as appropriate; Task reads also display titles.
- **Gates:** only work steps have them. IDs unique per step; `when` exists only for exit gates and names a declared result. Only `document` gates are supported; referenced `documentType` must be defined. A missing type is `reference-missing`; an invalid type definition does not invalidate an otherwise valid workflow.

### Task scope

`taskScope: edit` on a work step of a Task workflow lets the step's agent attempts change the Task's
scope, its whole main document `task.md` (issue 360). Absent (the default), `task.md` is read-only
for the step's agent attempts; the owner's writes are never limited by it, and a Specification
step's own Task drafts are governed by `produces: tasks`, not by this. The only value is `edit`:
read-only is the default and is never declared. The annotation is omitted from the parsed
definition when absent, so a workflow that does not declare it keeps its revision and its pinned
runs. On a Specification workflow it is a definition error (`/steps/<n>/taskScope`). The Engine
enforces it at the Task document write and the broker refuses earlier
([agent step execution](../runtime/agent-step-execution.md#scope)). It is an explicit, per-step
permission: the Engine never infers it from an archetype or profile name, and there is no general
per-document permission. The decision, with the readiness condition below, is
[ADR 0033](../decisions/0033-task-scope-permission-and-readiness.md).

## Executors and actors

A work step declares the executor classes that may do it: `executors: [agent, human]`, `[agent]` or
`[human]`. Every shipped agent step allows both; a human-only step (the seed's `acceptance`) stays
human-only. Every start of a work step (including a start that resumes the active attempt) and every
finish names its **actor** `{class, details}`, from trusted Runtime or CLI context, never from
agent-supplied input or a request body (`state/model.ts`, `operations/actors.ts`):

- **Agent:** `details {archetype?, provider, model?, sessionId?}`.
- **Owner (`OwnerActor`):** class `human`, `details {actorId, trust}`. The Runtime builds it from the
  authenticated subject (`trust: authenticated`, or `runtime:trusted-local` with `trust: local` when
  authentication is off); the CLI builds `local:<os-user>` with `trust: local`. `trust: local` is not
  proof of a human: an agent running as the same OS user looks the same.

### Executor admission

The rules:

- The core (`decide`) checks that the actor's class is one the step allows, and that an active
  attempt is resumed or finished only by an actor of the class that started it: a person never
  finishes an agent's attempt and an agent never a person's.
- The adapter adds that an active agent attempt started in a Session (its actor carries a
  `sessionId`) can be resumed and finished only by the same provider and Session id.
- The attempt records who started it (`actor`) and who finished it (`finishedBy`), and the host's
  opaque `hostData` given at its start (an agent attempt's binding, see
  [agent attempts](workflow-agent-attempts.md)); the core keeps it and never interprets it.
- The owner operations `returnToStep`, `setTaskStatus`, the Task resource commands,
  `abandonSpecification`, Confirm, Reject, Take over and Retry commit take an `OwnerActor`
  (`assertOwner`); anything else, including no actor, is refused the same way. Task create and edit
  accept an `AgentActor` only as the owned execution of an agent attempt Turn of a step that
  produces Tasks.
- **Effect authority** (`definitions/effect-authority.ts`, exhaustive over the effects): an effect is
  `agent` or `owner` authority; `approve-draft-tasks` is `owner`. An agent finish whose transition
  has an owner-authority effect or `confirmation: owner`, or that carries `taskDecisions`, takes a
  decision only the owner takes: inside an agent attempt it waits for the owner's confirmation;
  any other agent finish taking one is refused (`WORKFLOW_OWNER_DECISION_REQUIRED`). A person's own
  finish needs no confirmation.

Breaking a rule fails with `WORKFLOW_EXECUTOR_NOT_ALLOWED` before anything changes. The owner takes
an agent attempt over only through the explicit Take over operation (F17, the core command
`take-over`), never through a finish. No dispatch preference is stored: whether a person or an agent
does the next step is chosen when it starts.

**Which Session the next agent works in (ADR 0030).** The default is the run's newest Session of the
same role: one in which an agent of the step's archetype, or of a step in its `sessionGroup`, worked.
A Session that is archived, gone or was last interrupted is not the default.
The archetype's `sessionPolicy` decides which Sessions may be continued; the owner may choose any of
them. Its providers are a preference: they give the order of the agents proposed for a new Session and
refuse nothing. Usage limits and a finding that came back may change the default (decision 9). A person's attempt in between changes nothing: the role's Session is still read from the recorded agent attempts. A preferred Session that cannot be continued now is said,
and nothing falls back to a fresh Session on its own; the owner may still choose a new one.

### Finish without a result

A finish that names no result takes the step's one ordinary transition, the one transition that does
not escalate, however many escalating transitions the step also has (owner decision, rule B). A step
with two or more ordinary transitions, or with only escalating ones, needs the result named: a finish
without one is `WORKFLOW_INPUT_INVALID` and lists the results. Escalation is read from the
transition's `escalate`, never from a step, result or target name.

- An escalation is never taken without its result, even when the ordinary transition cannot be taken
  now: a finish without a result is then refused for the ordinary transition's reason (an unmet exit
  gate is `WORKFLOW_GATE_UNSATISFIED`, open Tasks `WORKFLOW_TASKS_OPEN`).
- A named result, escalating or not, goes through the same validation, authorization, gates and
  owner confirmation as before.
- A definition declares no default result, and nothing else is chosen on its own: this only decides
  which transition a finish without a result takes.
- One Engine function (`transitionWithoutResult`) decides it for every finish: the owner's, an agent's
  proposal and a held finish's confirmation. The action projection and the agent's step context mark
  that transition `withoutResult` and every escalating one `escalates`, so the CLI, the API, the
  broker and the UI show the same rule; the agent brief says which result a bare finish takes and that
  an escalation is taken only by naming it.

For the shipped Task workflows this means `implement` finishes without `--result` as before (it
takes `implemented`, result `done`), and its escalating `needs-spec-change` is taken only when named.
`review` (`pass`, `fail` and the escalating `needs-spec-change`) still needs its result.

### Results that judge work

A result of a work step may declare what it says about the work the step judged:

```yaml
transitions:
  - {
      id: approved,
      result: approved,
      verdict: passes,
      to: { terminal: completed },
      feedback: required,
    }
  - { id: rework, result: rework, verdict: returns, to: { step: implement }, feedback: required }
```

`verdict` is `passes` or `returns`. It does not depend on `feedback`: either verdict may need feedback
or not. One function reads it (`judgingResults`), and every surface takes the answer from there:

| Verdicts in the step               | Reading                                                                                   |
| ---------------------------------- | ----------------------------------------------------------------------------------------- |
| At least one result declares it    | Only declared verdicts count. A result without one judges nothing and is never filled in. |
| No result declares it              | Read from feedback: the results that need it return the work, beside one that does not.   |
| None declared, all need feedback   | The step judges work, but its results do not tell which passes it. Nothing is held back.  |
| None declared, none needs feedback | The step judges no work.                                                                  |

Only results that do not escalate count. The reading from feedback exists for definitions written before
`verdict` ([ADR 0040](../decisions/0040-findings-of-a-workflow-run.md#decision)); new ones declare it. A
step whose results do not judge work, such as `implement`, declares none.

A passing result is refused while a blocking
[finding](workflow-findings.md#results-that-open-findings-hold-back) of the step is open
(`WORKFLOW_FINDINGS_OPEN`). The projections, the agent brief and the CLI show the verdict of a result as
`verdict`, and the UI marks a result that returns the work by it.

`definitions validate` and the catalogue warn with `verdict-unclear`, and still load the workflow, when:

- a step declares only one side. Without `passes` no result is held back by open findings; without
  `returns` none sends the work back. A result without a verdict beside both sides is not reported;
- a step declares none, its feedback does not tell the results apart, and one of its results sends the
  work back while another lets it go on. That is read from where the results lead: the run comes to the
  step again from the target of one and not of the other. When it comes back from both, a target that can
  be passed before the step is first reached is the way back. A result that repeats the step is ignored.

The second case can name a step that is not a review, for example an implementation that may go back to
the design. The warning is then answered by declaring verdicts, or left as it is.

Adding `verdict` is a new revision of the workflow, like any other change of it: a run in progress is
finished on the definition it started with
([pinned definition](workflow-runs-and-handoffs.md#pinned-definition-and-handoff)). A SpecFlow version
from before `verdict` rejects a workflow that declares it as `schema-invalid`.

The optional
`findingSignals` of a workflow sets when
[findings that repeat](workflow-findings.md#signals-about-findings-that-repeat) are signalled to the
owner, and after how many returns by one step the work is left to the owner (`returnsToOwner`); absent, a workflow keeps its revision and the defaults apply.

### Open notes at completion

By default a Specification does not complete while an agent note is open and nobody accounted for it
([the completion guard](workflow-tasks.md#open-notes-and-the-completion-guard)). A Specification workflow
may allow it, at the top level of its file:

```yaml
openNotesAtCompletion: allow
```

`allow` is the only value. The notes then stay open and readable in the completed Specification, and the
finish says how many are left. It never covers open decision requests, which always hold the completion.
A Task workflow that declares it is refused (`/openNotesAtCompletion`). Absent, a workflow keeps its
revision; adding it is a new revision, like any other change.

### Delegated work of a suspension

An escalating transition of a Task work step may delegate what happens to the agent's uncommitted
work when an agent suspends the step with it ([ADR 0035](../decisions/0035-held-suspension-of-an-agent-attempt.md),
[ADR 0037](../decisions/0037-discarded-work-snapshot.md)):

```yaml
- id: blocked-by-specification
  result: needs-spec-change
  to: { step: implement }
  feedback: required
  escalate: true
  work: { delegated: [set-aside] }
```

`delegated` lists the dispositions SpecFlow applies without the owner: `commit` (as work in
progress), `set-aside` and `discard` (secured on a private ref and cleaned from the checkout). Only an
escalating transition of a work step may declare it; the Engine refuses it elsewhere when the
definition loads. The agent proposes a disposition with `workflow finish --work`:

- an explicit `--work` that the transition delegates is applied when the Turn ends;
- without `--work`, a set that holds exactly one of `commit` and `set-aside` applies that one;
- **discard is never implicit**: it is applied without the owner only when the transition delegates
  `discard` and the agent names `--work discard`;
- anything else, and a delegated set-aside or discard that cannot be carried out (a file Git cannot
  secure exactly), is held for the owner; the agent's finish is not refused. The owner's Confirm
  starts from the agent's proposal and the owner may choose another; the owner's choice is final;
- with no file of the agent's to set aside (only documents SpecFlow wrote for its Turns), a delegated
  set-aside sets nothing aside: the documents are committed, as with a delegated `commit`.

The decision is judged once, with the declared files, and recorded in the attempt's journal before
the step state is published; a finalize run again after a crash takes the recorded decision, never
the checkout as it is by then.

A disposition applied by delegation is labelled `Nevo-Delegated: definition` in the attempt commit.
The shipped workflows delegate nothing, so every suspension with work waits for the owner. The agent
brief lists, per escalating result, what is delegated and what waits for the owner.

### Idempotent finish

**Idempotent finish (F16).** A finish stores the digest of its request (step, attempt and the whole
input, `finishDigest`) on the attempt (`requestDigest`). A finish that names the run's last finished
work attempt with the same digest and actor is a retry: it returns the recorded result
(`FinishStepResult.replayed: true`) and changes nothing; when the original change did not finish
publishing, the retry first completes the pending journal (an empty change publishes it) and runs the
post actions again. Anything else naming that attempt is `WORKFLOW_ATTEMPT_MISMATCH`. A replayed
finish does not evaluate gates again.

## Gates

A work step may declare **entry gates** (checked before it starts) and **exit gates** (checked before it
finishes). They are user-definable conditions of the definition, so a project adds process checks
without code; nothing about a particular process is built in. The gate types are `document` and
`notes` (`command` and `human` gates are planned on the same model, F03):

```yaml
steps:
  - id: investigate
    kind: work
    title: Investigate
    executors: [agent, human]
    archetype: implementer
    purpose: Answer the open questions of the Task.
    exitGates:
      - id: findings # optional; default exit-<n> / entry-<n> (from 1)
        type: document
        documentType: research # a defined document type
        scope: subject # default; or specification (the Specification of a Task); or drafts
        requiredSections: [Findings, Open questions] # optional Markdown headings
        content: non-baseline # optional: not just the initial content SpecFlow wrote
        when: [answered] # exit gates only: just for these results; default every one
        label: Findings are written # optional display text
    transitions:
      - { id: answered, result: answered, to: { terminal: completed } }
      - { id: blocked, result: blocked, to: { step: investigate }, feedback: required }
```

### Document and section gates

- A `document` gate holds when its scope **registers** a document of `documentType` (the
  Specification's or the Task's document registry) whose file exists and, with `requiredSections`, has a
  heading for each text. One such document is enough. Otherwise its reason is `no-document` (the refusal
  names the type and the command that adds the document; the project need not define the type any more),
  `file-missing`, `sections-missing` (with the closest document and the sections it lacks) or
  `unreadable` (the only documents with a file could not be read: not a regular file, redirected, or a
  failed read; the gate fails closed and the rest of the projection is unaffected). Evaluation is
  `workflow/gates/`: pure over what a read found, and the read goes through the Documents capability
  (`readRegisteredDocumentsOfType`), never the execution store.
- **Section rules.** Only ATX headings count (`#` to `######`, any level, the closing `#` sequence
  dropped); setext (underlined) headings do not. A section matches a heading by its exact text after
  trimming, case-insensitive; inline markup is not stripped (`## *Risks*` matches `*Risks*`, not `Risks`).
  Ignored: a front matter block at the very start (`---` to `---` or `...`), fenced code (CommonMark: a
  fence closes only with the same character, at least as many, and no info string) and the lines of an
  HTML comment (`<!--` to `-->`). A required section has a non-whitespace character (schema).
- **Content.** `content: non-baseline` adds one condition on the document that satisfies the gate:
  it is past its initial content (content state `baseline`: the file is exactly the text SpecFlow
  generated when it created the document, such as a draft Task's `task.md` from its title and
  summary). The gate stays existential: it holds when **one** registered document of the type meets
  **every** condition together (a readable file, every required section, past its initial content);
  the other documents of the type do not matter, and the conditions are never met by different
  documents (one with the sections, another written). For example `architecture.md` written and
  `alternative-architecture.md` still at its initial content satisfy it. When no document meets
  them all, the reason is the furthest any got: `content-baseline` (a document with every section,
  still at its initial content; it is named), then `sections-missing`, `unreadable`, `file-missing`.
  A document is past its initial content once someone wrote it, it was created from given content,
  or its initial content was **accepted as it is** (`accept-initial`, a documents operation that
  drops the entry's recorded baseline without changing the file; a no-op on a document already past
  it). The value is the only one; the gate never asks who wrote the document.
- **Drafts (`scope: drafts`, issue 361).** Valid only in an **exit gate of a step with
  `produces: tasks`** (a definition error anywhere else, entry gates and Task workflows included:
  `/steps/<n>/exitGates/<m>/scope`). The gate is judged on **each Task the step owns as a draft**
  (`ownsDraft`) in the state the finish would leave: Tasks the finish's list creates are judged with
  the `task.md` the same change would write (generated, so `baseline`), revised drafts with their
  documents on disk, drafts the finish drops (cancelled) and Tasks created by hand are not judged. It
  holds when every such Task satisfies it in its own Task scope (for `task`, its single `task.md`;
  for another type, a document of that type the Task registers, with every declared condition).
  With no drafts it shows as **satisfied**, but a finish whose list creates new Tasks is still
  refused: those Tasks get only their generated `task.md`, so draft them first (with their content,
  or accept it; for another type, add that document) and list them. Unsatisfied, its `GateStatus`
  names every failing Task (`drafts[]`: `taskId`, `title`, the failing `documentId`, `reason`, in Task
  id order) and the refusal says how to fix each one for the gate's document type: for `task`, write
  the document, create the draft with its content, or accept the initial content; for another type
  (`documentType: test-plan`, `requiredSections: [Verification]`, `content: non-baseline`), add or
  write that document in the Task (`specs documents add <spec-id> --task <task-id> --type test-plan`),
  naming the sections and the content it still needs. The agent brief and the CLI start word it the
  same way. The Engine's own `task` document type needs no definition for this gate. The finish's
  `--tasks-file` is not restricted: it is the gate that decides.

### Notes gates

A `notes` gate (issue 374, ADR 0032) holds when no **effectively open** agent note of the
Specification is in its scope:

```yaml
exitGates:
  - id: specification-notes # optional, as for every gate
    type: notes
    scope: specification # default: notes about the whole Specification; or all: every note
    when: [proposed] # exit gates only, as for every gate (a result must declare `result`)
    label: Notes are settled # optional display text
```

- **Scope.** `specification` counts the open notes about the whole Specification, including a note
  whose Task fell back to the Specification (removed, cancelled, or its run finished; ADR 0032
  amendment); `all` counts every open note, whatever it is about. Valid as an entry or an exit gate,
  in Specification and Task workflows; it always reads the notes of the subject's Specification.
- **Full note state.** The gate folds every note of the Specification, never a brief's shortened
  list: effective status (a derived reopen and an unresolved conflict count as open) and the effective
  target. A finish of a `produces: tasks` step judges the notes in the state the planned change leaves
  (the drafts it cancels and the Tasks it creates decide a derived reopen or a fallback), and refuses
  atomically like any other gate.
- **Status and refusal.** Unsatisfied, its `GateStatus` (`type: notes`, `noteScope`) counts the open
  notes in scope (`openCount`) and names the oldest 20 (`notes[]`: `noteId`, `kind`, `title`, the
  effective `taskId`, and `fallback` with the Task it was recorded about). The refusal lists them and
  names the fixes: `notes resolve`, `notes reject` and, for `scope: specification`, `notes edit
--target-task` (move it to a Task that will handle it), with the `notes list --status open` read.
  The agent brief's "Finishing this step" (which also says a Task must exist before a note is moved
  to it), the CLI and the UI (each note a link to it on the Notes page) word it from the same facts.
- **Files that cannot be read.** A note file that does not read back may be an open note, so the gate is
  unsatisfied while there is one (`unreadable`: the paths), also with `openCount: 0`. This is the one way
  such a file holds a step other than the completion, and only where a workflow declares the gate.
- **Settled, not judged.** The gate guarantees that every note in scope was settled (resolved,
  rejected or moved); whether the settling is right is for a review step: a Specification attempt that
  reviews an earlier attempt of its run sees how that attempt settled each note in the brief's "work
  under review" group (reject reasons, resolutions with their Task, moves to a Task).
- **Planned and postponed notes.** A note the owner gave to Tasks is about the first of them that has
  a part left, so only `all` counts it. A note resolved `task-created` or `task-updated` counts for
  neither scope while its Task works: it is settled for the gate, and an agent that completes the
  Task has to say what happened to it. A note postponed for later in the Specification counts for `all`, and for `specification`
  only once every Task of the Specification ended. A note postponed outside the Specification never
  counts. With or without a gate, the completion of the Specification waits for every open note nobody
  accounted for, unless the workflow allows it
  ([workflow-tasks](workflow-tasks.md#open-notes-and-the-completion-guard)). That check answers before the
  exit gates, so on a transition that completes the Specification a gate with `scope: all` adds nothing
  unless open notes are allowed; a gate says at which earlier step notes have to be settled.
- **Excluded notes.** `countsForNotesGates` (`workflow/gates/notes.ts`) is the single predicate that
  decides whether an open note counts for any `notes` gate. A decision request
  ([ADR 0034](../decisions/0034-decision-requests-are-escalated-agent-notes.md)) never counts, whatever
  its phase: the completion guard waits for it instead
  ([workflow-tasks](workflow-tasks.md#decision-requests-and-the-completion-guard)), and a gate that
  counted it would ask an agent to settle what only the owner may decide.

The seeded `specification-standard` workflow declares a `notes` exit gate with `scope:
specification` on `breakdown` (it applies to every breakdown result: its `proposed` transition has no
`result`, so it cannot name it in `when`) and one with `scope: all` on `acceptance`.

### Gate projection and evaluation

- **Neutral core.** Gates are SpecFlow annotations of a work step (`SpecFlowAnnotations.work`); the
  `@nevo/workflow` core carries them opaquely and never evaluates them. Annotations are part of the
  compiled definition, so gates are covered by its revision and a run keeps the gates it was pinned with.
  A step without gates has no gate fields at all, so adding the feature did not change the revision of
  existing workflows.
- **Inspection.** The action projection reports each gate as a `GateStatus` (`satisfied` or
  `unsatisfied`, with `scope` as link data): every finish transition lists the exit gates that apply to
  it and is `unavailable: gate-unsatisfied` while one does not hold (unless a rule before it
  applies, see [action projections](workflow-action-projections.md#decision-requests-328-s2)); a startable step lists its
  `entryGates`, and unsatisfied ones are the start blocker `gates-unsatisfied`. The inspection writes
  nothing.
- **Authoritative check.** `finishStep` evaluates the exit gates of the taken transition inside the
  lock after every input rule and the open-Tasks rule of a completion (so `WORKFLOW_TASKS_OPEN` wins,
  as in the projection), on the planned change, before anything is written; a start (not a resume)
  evaluates the step's entry gates after the Task's own readiness and context checks. An unsatisfied
  gate refuses with `WORKFLOW_GATE_UNSATISFIED` (`GateUnsatisfiedError`: `phase`, `step`, `gates`). A
  repeated finish (F16 replay) returns the recorded result without evaluating gates again.
- **Atomic refusal.** The exit gates are part of planning the finish (`completeFinish`, also for an
  agent's proposal and its finalize, and for the owner's confirmation): a refused finish applies
  nothing of itself, so no Task is created, revised or cancelled, no `task.md` is written, the run,
  its journal and transitions are unchanged and no attempt commit is made. A `drafts` gate is judged
  on the change's own working set (`ExecutionWorkingSet`), so it sees the state that change would
  write, not the state before it; a `notes` gate folds the notes with that working set's Tasks
  (`gateNotesOf(store, base, planned)`). A `document` gate on the subject of an agent's finish counts
  the documents that finish hands over, before they are written
  ([agent step execution](../runtime/agent-step-execution.md)); its refusal for a missing document names
  that way beside `specs documents add`.
