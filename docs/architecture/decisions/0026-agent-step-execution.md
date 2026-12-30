---
id: adr.0026-agent-step-execution
type: adr
title: Agent step execution — an agent runs one workflow step through a Runtime broker
status: current
date: 2026-11-21
scope: specflow
areas: [workflow, runtime, ai, security, cli]
tags: [agent-execution, broker, capability, claims, commits, confirmation, trust-model]
summary: >
  The owner can let an agent run one Specification or Task step ("Run with agent"). The agent's
  product CLI writes through a per-user local broker of the Runtime, authenticated by a per-Turn
  capability and admitted as the Turn's own execution claim; its finish is a proposal the Engine
  finalizes with the claim settlement once the process is proven stopped; the Engine commits the
  attempt's attributable work as one commit at finish; decisions only the owner takes wait for
  Confirm or Reject. Access to owner routes is the configured authentication mode only; the
  protocol is cooperative, not containment.
related:
  - adr.0028-agent-executions-scoped-to-their-checkout
  - architecture.runtime.agent-step-execution
  - architecture.workflow.workflow-kernel
  - architecture.runtime.workspace-execution-claims
  - architecture.runtime.specification-documents
  - architecture.runtime.specflow-lifecycle
  - adr.0018-engine-commit-policy-and-manual-commit
  - adr.0023-neutral-workflow-coordinator-and-manual-execution
  - adr.0024-tasks-are-resources
  - reference.api.specification-workflow
  - reference.cli.specflow-specification-commands
  - product.specflow.specification-creation
---

# 0026 — Agent step execution

## Status

Current. Owner decisions D11 to D20 of PR #169 (2026-11-16), the orchestrator decisions and plan
amendments of 2026-11-20, the owner decisions of 2026-11-21 (no device pairing, naming, commit at
finish), the owner decision of 2026-11-26 (the provider's work mode decides shell commands,
D20) and the owner decision of 2026-11-27 (the owner talks to an open attempt from its Session,
D23, superseding the rule of this PR that refused an owner message during an open attempt), and the
owner decisions of 2026-12-02 (the agent profile as a mandatory reference and the layers of what an
agent works with, D13; one meaning for owner messages, D23), and the owner decision of 2026-12-26 (an
agent asks to change its own Task, D24), and the owner decision of the same day that every agent may
search the web and read public pages (D20), and the owner decision of 2026-12-29 on what a Turn that only
plans may do (D20). D15 is amended by
[ADR 0035](0035-held-suspension-of-an-agent-attempt.md) for escalating finishes with uncommitted
work only.
Builds on [ADR 0023](0023-neutral-workflow-coordinator-and-manual-execution.md) (executors
and actors), [ADR 0024](0024-tasks-are-resources.md) (Tasks as resources) and
[ADR 0018](0018-engine-commit-policy-and-manual-commit.md) (commit policy, ledger, manual commit),
which it extends with the attempt commit and ledger authors. The proposal that led here is
`ideas.specflow-engine.reusable-workflow.agent-execution` (superseded).

## Context

A dogfood run on 2026-11-16 (PR #163 build) had one managed Session write a whole Specification, six
Tasks and a tested code change on this repository. A person had to do every Start, Finish, approval
and Task creation, and the run showed:

- **B1.** `tasks create` and `tasks edit` inside the agent's own Turn failed with `SPEC_BUSY`: the
  project-wide execution claim excluded every Engine writer, the agent's own CLI included.
- **B3.** Documents, Tasks and code the agent wrote were never committed; a finish committed only
  `.execution/`.
- **B6.** A new `decisions.md` was a file, not a registered document.
- **Gaps.** Every brief was typed by hand; about 30 permission prompts for read-only tools and the
  product CLI; the owner approved the breakdown and the Task review although the agent could have
  proposed them.
- **Review finding.** With `runtime.authentication.mode: none` any local process, the agent
  included, can call the owner routes.

The kernel already had an agent actor and the rule that an agent attempt with a `sessionId` is
resumed and finished only by that Session, but nothing started such an attempt, no trusted producer
built the actor, and writer admission ignored claims for workflow writes (F05).

## Decision

### Naming

The capability is **agent step execution** in code and API (`AgentStepExecution*`, routes
`.../workflow/agent-execution`); the UI action is **Run with agent** beside **Start step**, shown
only when the current step's `executors` include `agent`. "Ask agent" is not used in product copy.
Explanations of states and refusals are Engine data, never generated text.

### D11 — An invocation capability and a local broker

1. When a write Turn of a Specification-associated Session is admitted, the Runtime mints a
   **capability**: `nvcap_` plus 256 random bits, bound in the Runtime process to the invocation,
   Session, Turn, Specification (and Task), the claimed workspace, the scope and the agent actor.
   It is never persisted, compared in constant time, admits requests only while the Turn's claim
   is `dispatched` and is revoked when the Turn ends; revocation waits (bounded) for broker calls
   already running, and a call still running then makes the Turn `unknown` rather than settled.
2. The provider process gets `NEVO_AGENT_BROKER` (the endpoint) and `NEVO_AGENT_CAPABILITY` in its
   environment. The product CLI, finding the capability, sends every write to the broker and never
   opens the Engine for writing; a command that is neither a local read nor a brokered write is
   refused. Without a capability the CLI is unchanged, so an unrelated process is still refused by
   the claim.
3. The broker takes the actor, claim, Session, Turn, workspace and scope from the capability alone;
   a request that names any of them (or an owner, `ignoreClaims`, an operation id) is refused, not
   ignored. It derives the Engine operation id from the invocation id and the client's request id,
   checks the scope and that the Specification still lives in the claimed workspace, then calls the
   same Engine use cases the UI calls, as the Turn's **owned execution**.
4. **Owned-claim admission** has two forms: `turn` (the broker's writes, only while the named claim
   is `dispatched`) and `finalize` (only the Engine's own finalize section, any unsettled phase,
   `unknown` included). Every other unsettled claim still refuses the write. Every workflow write
   (start, finish, return, wait re-evaluation, abandon, every Task command, archetype edits,
   definitions install) is admitted against the claims with Git on or off (F05 closed for agent
   claims).
5. The broker is a per-user local endpoint, never a TCP port: a Unix domain socket in a fresh `0700`
   directory owned by the user, or a Windows named pipe with an unguessable name created with
   Node's default pipe security (orchestrator decision: no native ACL code).
6. An agent write to a path whose uncommitted ledger entry carries another author's operation is
   refused ("commit it first"), so no path mixes two authors' uncommitted changes.

### D11b — Turns without an attempt

A write Turn of a Specification-associated Session that is not an agent attempt (an ad-hoc
conversation) may create, save and classify documents of its home Specification. The explicit
`documents.authoring` operation also permits Draft/Ready declarations for registered text of that
Specification (owner decision #232, 2026-12-03); it grants no Task document declaration or automatic
completion. It may also record agent notes about that Specification (`notes.add`,
[ADR 0031](0031-agent-notes.md), owner decision 2026-12-10) and resolve, reject, reopen or retarget
them (`notes.resolve`, `notes.reject`, `notes.reopen`, `notes.retarget`,
[ADR 0032](0032-agent-note-lifecycle.md)), and escalate one to a decision request (`notes.escalate`,
[ADR 0034](0034-decision-requests-are-escalated-agent-notes.md)).

It may create Tasks of that Specification, only as drafts (`tasks.create`, owner decision 2026-12-25).
The whole scope of the draft is given when it is created: the Turn cannot change, remove or approve a
Task, and nothing works on the draft before the owner approves it. Its origin is the Session. A finish,
an existing Task and a step of the workflow still need an attempt.

A Turn SpecFlow starts to carry out a decision of the owner
([ADR 0042](0042-automation-of-a-specification.md), point 15) is such a Turn, with the same scope. Unlike
other Turns without an attempt it gets the command list of a step Turn (D20), because nobody may be there
to approve a command (owner decision 2026-12-25). The list only spares the question: what the Turn may
write is still judged by the broker and the Engine.

### Scope of an attempt

Derived in the Engine from the attempt's journal and the pinned step definition, never taken from a
request: the documents of the subject (a Task's own documents for a Task subject), Task create and
edit only when the step declares `produces: tasks` (origin `produced` by that step), and the finish
proposal of exactly the bound step and attempt. Never a Task status decision, return, Abandon,
Close, manual commit, Confirm, Reject or a write to another subject. The only configuration is
what the step definition declares explicitly (`produces: tasks`, `taskScope: edit`), never a name of
an archetype or a profile.

**Task scope** (owner decision 2026-12-11, issue 360). A Task's scope is its whole main document
`task.md`. A Task subject's attempt may change it only when its step declares `taskScope: edit`
(Task workflows only); otherwise `task.md` is read-only for the attempt, and its other writes
(other and new Task documents, notes, the finish) are unchanged. The Engine's Task document write
refuses it (`DOCUMENT_PROTECTED`, cause `task-scope-read-only`); the broker refuses it earlier
(`AGENT_SCOPE_REFUSED`, reason `task-scope-read-only`), `scope.describe` answers `taskScope`, and the
brief says it ([agent step execution](../runtime/agent-step-execution.md#scope)). Such an attempt may ask
the owner for a change of the text (D24).

**Rework of the step's drafts** (owner decision 2026-11-25). A later attempt of a step that produces
Tasks (after a review requested changes) may edit and delete the step's current Task drafts from any
earlier attempt: `tasks edit`, `tasks remove` (`tasks.remove`) and the documents of a draft
(`documents.*` naming the draft's `taskId`). The scope admits a draft's documents by shape
(`draftTasks`); the Engine judges the Task at the write (`assertAgentDraftTask`: still a `draft`,
origin `produced` by this step, in the step's active agent attempt). A Task that is approved or
started is never changed by the agent: the refusal says so, and to drop it the agent proposes a
`cancelled` task decision in its finish, which the owner confirms (D17).

### D12 — A finish proposal finalized with the claim settlement

The agent submits the owner's finish input plus the files it changed outside SpecFlow
(`changes.paths`; without them the Engine takes the changed files it detects, the set an explicit
list must equal, and names them in its answer: every dirty file outside SpecFlow's folders the
Engine did not write, whoever changed it; an explicit list or an explicit none is the strict form).
The Engine validates it completely with an owner's finish rules and the attribution checks, and
records it in the attempt's local journal; nothing in the execution store
changes during the Turn. Same proposal again is a replay; a different one replaces it while not
finalized; a proposal of an earlier or stopped Turn is refused.

Once the Turn ended and its process is proven stopped, `finalizeAgentAttempt` takes the project
control lock **once** and, through lock-held forms, journals what the finish is judged on (the
declared paths' content hashes as the attribution check read them), publishes the step state (the
proposal re-validated, or the owner's recorded return), records the attempt's journal (outcome, the
Turn's dirty set, the pending post actions) and settles the claim with the native-result receipt, in
that order. These are separate durable publications, not one transaction; while the claim is
unsettled no other writer is admitted, and recovery runs the same operation again (the finish
replays by its request digest, with the journaled hashes only: an edit made after a crash is never
attributed to the agent, and the attempt commit refuses it as changed). A re-validation refusal is recorded on the proposal, the claim settles and the
attempt stays active. Post actions run after the lock is released. A Turn's end never advances a
run; only a finalized proposal does.

### D13 — Context as references

The Engine extends the step context with the subject's registered documents, the document types
the agent may register and, for a Task, the resolved context as references with sha256 digests in
declared order (only `instructions` inline), bounded by budgets; the digest of the resolved context
is recorded on the attempt. The Runtime renders the brief from that data, wraps every value from
files, definitions or people in labelled untrusted fences (except the agent profile and the owner's
own messages, below and D23), and generates the operations section
and exact CLI forms from the same command table the CLI routing reads, filtered by the Turn's scope.
`nevo-specflow workflow context` prints the same data.

**Incremental brief** (owner decisions D1–D3 of 2026-12-09, superseding "no delta brief"; dogfood:
a re-sent attempt repeated 94% of its brief, one Session got the same 11.4k brief eight times, a
retry after review repeated 82%). The brief is a list of sections with stable ids; a Turn's request
carries only what the native conversation it resumes does not hold, compared deterministically by
the sha256 of each section's id and text, without any model call: a new section is sent, an
unchanged one is left out (named by its title), a changed one is sent again marked updated,
and one delivered earlier that no longer applies is withdrawn by name. The header (attempt and
finish identity), the step's purpose and instructions, the handoff, the operations allowed in this
Turn, the routing table, the finishing rules and the owner's answers and messages are sent every Turn, so the current context and permissions are never
only "earlier in this conversation"; the full operation syntax is sent only when new or changed.
The Session store keeps the last delivered version per section and native conversation, recorded
only once the provider's model answered the Turn (a Turn dispatched and ended unanswered marks
every section it sent differently, changed, new or withdrawn, uncertain: the next Turn sends it
again when it applies and withdraws it again when it does not), and forgets it when the provider reports a
compaction; a new native conversation has none, so it gets the full brief. Where a provider reports
no compaction, nothing detects one: the omission line names `nevo-specflow workflow brief`, a read
that prints the full brief of the current Turn. Security is unchanged: a narrower scope is always
visible in the allowed operations, and the syntax and registration sections it changes are sent
again or withdrawn. The generated brief stays separate from the archetype's and profile's own
instructions. The step's previous attempt is not sent to the conversation that wrote it.

**One routing table** (2026-12-23). Where a finding, a defect elsewhere, a mistake in the approved
design or a question goes is said once, in a table generated from the step's own results, gates and
subject, not in several sections with competing rules. Finish options are shown only where the step
takes them.

The brief points to the repository's own rules for agents (dogfood 4b): the Claude provider runs
with no setting sources, so it reads no `CLAUDE.md`, and Claude Code does not read `AGENTS.md`. A
Repository instructions section names the file the project sets in `sessions.agentInstructions` (a
repository-relative path), else tells the agent to read `AGENTS.md` at the repository root when
there is one. Its rules also say that everything that changes in the worktree during the attempt is
the attempt's work: the agent never reverts or sets aside its own changes (`git checkout`,
`git restore`, `git reset`, `git stash`, `git clean`) and compares with an earlier state without
touching the worktree (`git diff`, `git show`) or in a copy under the scratch folder.

**The agent profile is a mandatory reference** (owner decision 2026-12-02). An agent archetype's
`profile` is the path of the profile's instructions file from the repository root (for example
`.agents/skills/nevo-agents-reviewer/SKILL.md`), not an id: no registry or resolver of profile ids
exists, and a path is what the agent reads, so an id would only add a mapping to maintain. The
loader refuses a profile that cannot name one file of the repository (absolute, a drive letter, a
backslash, a `:` as in a former `nevo-agents:*` id, an empty, `.` or `..` segment, glob
characters) as a definition problem at `/profile` that says what to write instead. Whether the file
exists is a fact of the checkout the agent works in, which may be at another commit than the
Project Home, so the Engine resolves it there at every agent start and every Continue, inside the
start's checks and before anything is written (for a new attempt before the owner's commit of the
workflow state too): one regular file inside the checkout, read by its exact path and never as a
folder or glob (a symbolic link, a folder, a missing file or a path that resolves outside it is not
one), spelled in the letter case of the file on disk (a path a case-insensitive filesystem accepts
would fail on Linux), with its size and sha256 (`AgentStepContext.profile`). A profile that does not
resolve refuses the start or the Continue (`WORKFLOW_NOT_CONFIGURED`, naming the archetype, the path
and the fix, first the usual cause: a Specification branch older than the project's definitions,
which the owner fixes with Update branch, [ADR 0038](0038-specification-branch-update.md), or with Git), never silently. The explicit check before Run with agent
and Continue (`agent-execution/check`, which reads the checkout) explains it first, as the agent
option's `profile-missing` reason with the Engine's sentence (`agentStartProfileProblem`); Create with an
agent says it after Create, as its first step's refusal. The brief renders it as a plain section in
SpecFlow's own words, not a fence: "## Your role: <archetype title>", the file and its digest, to
read before starting (unless that same version was read earlier in the conversation, so a new
Session or another provider after a Continue reads it again) and to follow in the step for its
duties, working rules and definition of done; it never overrides SpecFlow's rules, the Turn's
permissions or its safety limits. The content is never inlined. A profile cannot change the
provider launch: the isolation flags (no setting sources, no slash commands, no Skill tool) stay,
and native skill loading is out of scope. The shipped default archetypes name no profile (a
`nevo-agents:*` id named files only this repository has) and carry their role as inline
`instructions`, so they work in any project; this repository's own definitions point to its
generated profile files.

**Layers of what an agent works with** (owner decision 2026-12-02):

- the SpecFlow brief carries the execution context and the workflow rules (this ADR);
- the step instructions say what to do in the step;
- the agent profile says how the role works (its duties, working rules and definition of done);
- the repository instructions (`sessions.agentInstructions`, else `AGENTS.md`) say how to work with
  this project: setup, build, test and lint;
- skills (later, not part of this decision) carry extra knowledge.

The brief also says, in no technology of its own, that the agent works in a checkout created from
Git that may not have the project environment prepared (dependencies, generated or build output)
and should prepare it as the repository instructions say before running checks (#254).

Inside a Turn the CLI runs `docs check` in its read-only form (#254), and an option not listed as
read-only refuses it (`READ_ONLY_FORMS` in the CLI routing). `--write`, which regenerates the index,
runs in an agent attempt that ends with a finish (`ATTEMPT_OPTIONS`): the index is an ordinary file
the finish attributes and commits. It stays refused in every other Turn.

The brief lists the bound step's results exactly (each `--result` value with its label, target and
whether feedback is required; a single-exit step finishes without `--result`), and a finish with
another value is refused naming the allowed values the same way. It also states the command size
limit (`AGENT_COMMAND_MAX_BYTES`, 7000 bytes: document text goes in a file, `--content-file`) and
that document paths are relative to the Specification folder (a create path starting with `specs/`
is refused `DOCUMENT_PATH_INVALID`, since it would nest the Specification inside itself). The Turn's
request entry in the Session carries `origin: specflow-step-brief` (subject, step, attempt and the
handoff as data), so a client shows it as SpecFlow's brief rather than a person's message; the agent
receives the same text.

The brief gives the agent what it otherwise searches the repository for (dogfood rounds 2 and 3:
16–50 approved commands per Specification were `--help` calls and greps of the CLI source for an
argument format). Under each command it lists the meaning of every option the form names, taken from
`AGENT_COMMAND_USAGE`, which is generated from the real `nevo-specflow` program (a Vitest file
snapshot in the CLI package fails while the generated file is stale); the forms themselves come from
the command table and a CLI test checks they use only the program's options and arguments. It also
lists the task types of a step that produces Tasks, the Specification's Tasks (id, type, title,
status, dependencies; at most 40, then a count and `tasks list`), the documentation commands
(`docs search` in natural language, `docs find`, `docs get`) and which tools run without the owner:
Read/Grep/Glob and Write/Edit inside the worktree, the web where the Turn may use it, and product CLI command lists as D20 approves them;
any other shell command is decided by the Session's work mode (in Auto it may run without asking, in
other modes it may wait for the owner).

### D14 and B3 — Attribution at the boundary

With Git on, the Engine judges the checkout (`git status`, ignored files never counted):

- a new attempt starts only from a baseline the Engine can attribute (`WORKFLOW_DIRTY_BASELINE`);
- Continue is refused while files changed since the previous Turn's recorded dirty set
  (`WORKFLOW_BASELINE_CHANGED`);
- a finish is refused while the Specification directory holds an uncommitted file without a
  document type (`WORKFLOW_UNREGISTERED_DOCUMENTS`), a SpecFlow file differs from its last Engine
  post-image (`WORKFLOW_ENGINE_FILE_EDITED`), a project file that controls agents (instructions,
  profiles, definitions, configuration) changed (`WORKFLOW_PROJECT_CONFIG_EDITED`: restore it, or the
  owner commits it), the declared paths differ from the dirty set outside
  the Specification directories and the Engine namespace (`WORKFLOW_UNDECLARED_CHANGES`), or an
  untracked Git repository sits inside the checkout (`WORKFLOW_NESTED_REPOSITORY`).

The same checks run at submission and at the finalize re-validation. With Git off none of them run.

### D15 — One attempt commit, at finish

A finalized attempt gets one Engine-owned commit on the branch its checkout is on, whatever
`git.commits.auto.documents` says, made through the manual commit (its lease, journal
and prune), from the contents the attempt recorded and never from a later edit
([ADR 0013](0013-engine-owned-commits-and-protected-branches.md), point 9). It holds the Specification's ledger entries only the attempt's Turns made, judged by each
entry's durable author set (never truncated like the kept operation ids), and the declared paths
whose content still has the hash recorded at publication. An entry the attempt changed together with
someone else (`ATTEMPT_COMMIT_MIXED_AUTHORS`), a declared path that could not be hashed
(`ATTEMPT_COMMIT_UNATTRIBUTABLE`) or a path changed since (`MANUAL_COMMIT_CONFLICT`, naming it)
refuses the whole commit. Every write made under an attempt's Turn, or for it (its start), goes to
the ledger with its execution author whatever the commit policy, never to the automatic-commit
queue; the queue's other changes may be committed before it, never the attempt's. The owner's
`commit-execution-state` never takes an entry an agent Turn wrote (it holds it, with what travels
with it), so the agent's work is only ever in its attempt commit. The subject is `spec(<subject>): <step title> (attempt n) by agent in <slug>` with the
trailers `Nevo-Action: attempt-commit`, `Nevo-Attempt`, `Nevo-Step` (and `Nevo-Task`). It replaces
`commit-execution-state` for agent attempts. A failed commit fails nothing already published: the
owner retries it (`.../workflow/attempt-commit/retry`, `workflow retry-commit`). Running with an
agent is the owner's authorization to execute the step and to make that commit; there is no Accept
step. **Owner decision 2026-11-21:** the attempt commit also runs when the result then waits for
the owner's confirmation, so the owner decides on committed work and no agent work is left
uncommitted by a Reject.

**Commits of one checkout wait for each other.** The attempt commit, the commit of a decision's Turn and the
commit of an owner's decision wait up to 120 seconds while another commit or document write of the checkout
runs, instead of failing. A decision made between the end of a Turn and its attempt commit waits for that commit
in the same way. A commit that failed for another reason still refuses at once.

**An attempt commit waits for an unfinished Git operation** (owner decision 2026-12-27). It stays pending and is made
by itself after a merge, rebase, cherry-pick or revert, only while it is still the same commit
([ADR 0047](0047-one-rule-for-an-unfinished-git-operation.md), point 9).

**The Turn that carries out a decision** ([ADR 0042](0042-automation-of-a-specification.md), point 15)
has no attempt, and its work is committed in the same way when it ends, whoever started it: one commit
of the ledger entries only that Turn made, whatever `git.commits.auto.documents` says. It declares no
paths, so files changed outside SpecFlow are never in it. Shared or edited entries refuse it. The subject
is `spec(specification): decision "<note title>" by agent in <slug>`, with the trailers
`Nevo-Action: decision-commit`, `Nevo-Note` and `Nevo-Decision`. Otherwise the draft Task it leaves would
refuse the next start. Every other Turn without an attempt follows the commit policy.

**Amended by ADR 0035 (owner decision 2026-12-15, #328):** an agent's escalating finish (a
suspension of a Task's step) that leaves uncommitted work is not committed at the finish: it is
held inside the open attempt for the owner (`held-suspension`). Confirm commits the work as work in
progress (`Nevo-Outcome: suspended`, `Nevo-Work: commit`), Reject continues the attempt with no Git
effect. Without work it is published at once. Every other finish is unchanged.

**Admission while an attempt commit waits (owner decision 2026-11-23).** With Git on, while a
finished attempt's commit is pending or failed, every workflow write of its Specification (and its
Tasks) is refused before anything is written with `WORKFLOW_ATTEMPT_COMMIT_REQUIRED`, naming the
attempt: start, finish, return, wait re-evaluation, abandon, Confirm, Reject, Task create, edit,
removal and status, and a new agent start. It is one rule of the execution store's admission
(`attempt-commit-admission.ts`), not a check per command; writes under a running Turn's own claim
are not guarded (one claim at a time: such a Turn was admitted before the attempt finished, and it
writes only its own attempt's entries). Other Specifications are unaffected. The projection says it
before the click: `attemptCommit` names the attempt, `start`, `finish`, `return`, `confirm` and
`reject` carry `unavailable` (`attempt-commit-pending`, or `attempt-commit-failed` with its `code`),
the next step's agent option is unavailable with the same reason and the Task actions and New task
are `attempt-commit`. The owner retries the commit first.

**Document writes while an attempt commit waits (owner decision 2026-11-23).** The same wait guards
the agent's files outside the workflow store: the document writer's reservation (where it already
refuses an agent building on another author's uncommitted change) refuses every write not made
under one of the waiting attempt's own Turns to a path that commit takes (its ledger entries, mixed
ones included, and its declared paths): save, create, rename (both paths), move, delete and Task
document edits alike, the owner's included, with `DOCUMENT_COMMITS_PENDING` (`cause:
attempt-commit`, `paths`, the message naming the attempt), before anything is written or queued.
It is path-level: the other documents of the Specification stay editable (a create, which writes
`specification.yaml`, waits only when the attempt changed that file). The document tree says it
before the click: `attemptCommit` names the attempt and the held paths, their actions are
unavailable with reason `attempt-commit`, and the editor shows the note with Retry commit. So
neither a refused owner save nor, with automatic commits on, a queued owner commit takes the agent's
file, and the first Retry commits the attempt.

**Commits and Close while an attempt commit waits (owner decision 2026-11-24).** No other commit
takes a held path: the manual commit (Specification and Workspace scope, the owner's
`commit-execution-state` included) refuses a selection that contains one, at its admission and
again under the lock of its reservation, with the same `DOCUMENT_COMMITS_PENDING` (`cause:
attempt-commit`). The one exemption is the attempt's own attempt commit, identified by an
in-process authority minted for that attempt by the attempt commit runner, never by the caller
being internal. Close never accepts a held path as execution state it archives along (pending or
failed alike, for the closing Specification or a sibling) and refuses before it reserves
(`DOCUMENT_COMMITS_PENDING`, `commit-uncommitted`, the attempt listed in `attempts`, D16); the
archive effects check again. So a Retry always holds all of the agent's work.

**One source of truth (owner decision 2026-11-24).** Which uncommitted paths finished agent attempts
hold, and which operation may take them, is one Engine query (`attemptCommitHolds(workspaceId)`,
computed by the workflow from its attempt journals and the ledger), keyed by the checkout of the
Specification acted on, not the checkout the Engine was opened on. The workflow admission, the
document writer and tree, the manual commit, Close and the owner's `commit-execution-state` are
thin adapters over it; there is no second list of failed attempts or of agent executions.

**The wait fails closed.** An attempt journal that cannot be read, or a listing cut short (or, once
an attempt waits, a ledger record that cannot be read), may hide what waits: the workflow admission
refuses `WORKFLOW_STATE_CORRUPT`; the document writer, the manual commit and Close refuse
`COMMIT_BLOCKED` (`blockedBy: attempt-record-unreadable`; the tree reports `commit-blocked`); the
owner's `commit-execution-state` holds the agents' entries (`WORKFLOW_STATE_CORRUPT`), until the
record is repaired.

**Every owner change is the owner's commit.** Reject and a Return (one that applies now, and one the
finalize of a stopped Turn applies, right after it) run `commit-execution-state` like Confirm,
seeded by the change's own operation ids, so it takes only
what those operations wrote (closed under shared operation ids) and never another subject's records
(**owner decision #259**). A new agent attempt (Run with agent, Hand to agent) sweeps nothing: it first
commits only the owner's own workflow state of the subject (the owner's operations on the subject's
run record, with what travels with them) the same way, and any other uncommitted workflow state is
explained before action in the start form and refused `WORKFLOW_OWNER_STATE_UNCOMMITTED`, naming the
files, before anything is committed (and again after the start's commit for what that commit held:
a hand edit, a shared file with another operation's change, a failed commit); the owner commits it
on the Branch page. The clean-baseline and attribution rules are unchanged. The owner's
`commit-execution-state` is never `completed` while it left an owner change uncommitted because of
agent work: `failed` `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` (tied to a waiting attempt) or
`WORKFLOW_STATE_CORRUPT` (an attempt journal cannot be read, so the authors cannot be told), with
the held paths. A new agent attempt makes that commit only once its own start checks (expected
position, actor, readiness, context, entry gates) passed with nothing written. So
`ATTEMPT_COMMIT_MIXED_AUTHORS` is unreachable through SpecFlow's own actions; it stays as the
fail-closed refusal of a change made some other way.

### D16 — Close lists, never discards

Close keeps refusing dirty paths it does not archive. Its preview lists them as the
`uncommitted-changes` blocker; agent attempts whose commit failed are listed apart (`attempts`) with
the remedy "retry the attempt commit". The product has no discard operation (superseded by
[ADR 0037](0037-discarded-work-snapshot.md): the owner may discard an agent's work, recoverably; Close
still never discards uncommitted changes by itself).

### D17 — Owner authority and confirmation

**Amended by [ADR 0049](0049-saved-answer-to-an-agents-result.md)** (2026-12-28): Confirm and Reject are
taken while an agent works in the checkout too; the answer is saved and applied after that Turn.

The Engine classifies each effect by authority (`approve-draft-tasks` is owner authority); a
transition may declare `confirmation: owner`; non-empty `taskDecisions` are owner authority too. An
agent attempt's proposal that takes such a decision is finalized into the core position
`awaiting-confirmation`: the attempt ends with its transition, the drafts it produced are written,
its attempt commit runs, and nothing else applies. **Confirm** (owner only) takes the transition with
its Task decisions and effects as an ordinary owner write, judged again by every finish rule, and is
committed by the owner's normal path (`commit-execution-state`), never attributed to the agent; it
applies exactly what the owner was shown (`confirmsDigest`, else `WORKFLOW_CONFIRMATION_CHANGED`).
**Reject** returns the run to the step, ready, with the owner's feedback as its handoff. Both are
idempotent by a request id. An agent finish outside an agent attempt that takes such a decision is
refused (`WORKFLOW_OWNER_DECISION_REQUIRED`). A person's own finish needs no confirmation. A held
suspension ([ADR 0035](0035-held-suspension-of-an-agent-attempt.md)) is decided with the same
Confirm and Reject but is not D17: its attempt is still active, and a transition that also needs
D17 waits for that confirmation after the suspension's Confirm.

### D18 — Which Session

**Amended by ADR 0030** (2026-12-08): the archetype's `sessionPolicy` (`any`, `own`, `fresh`) and the
work step's `sessionGroup` replace the `independent` facet and the transition's `session: reuse`; a
new attempt's start names its Session: a new one, or any Session of the run the policy allows, the
default being the newest one of the same role (amended 2026-12-23). Which Session and agent a start
proposes, with usage limits and the authors of the judged work, is ADR 0030 decision 9 (2026-12-24);
the archetype's providers are a preference and refuse nothing. It is
resolved once for the projection, the check and the start. The owner may change provider and model only for a
fresh Session; the launch is recorded on the attempt.

A configured model the provider does not list (and, for a fresh Session, a provider the archetype
lists without a model or no preferred provider at all, `providerRequired`, #317) is **not
assigned** (owner decision 2026-11-25): the
projection and the check report the option `available` with an empty `launch.model` and
`modelRequired: true`, never the unknown id, and a start without the owner's choice from the
provider's list is refused. A fresh Session runs in the provider's recommended work mode for the
active environment, unless the project overrides that provider's default
(`sessions.providers.<id>.defaultModeId`). A continued Session uses its current saved mode. The
owner may change that selection while the attempt is open; it applies to later Turns and does not
rewrite the mode recorded on earlier Turns. The option names the Session's current mode
(`workMode`, the catalogue's title). Messages to a running attempt carry no mode override; a
separate Session mode command persists the choice. Its title is the step and attempt it was made for ("Break the solution down · attempt 2",
with the Task title for a Task subject). A Session created before it was titled so (titled "Agent
step execution", or untitled) is named so at read time in the Specification Overview, from the
committed attempt records that name its Session; nothing is migrated. Every Session read (the list,
the single Session, its live projection and the Overview's Sessions) carries the same facts as
`agentStep` (`stepId`, `stepTitle`, `attempt`, `taskId`, `taskTitle`) for a caller who may view
the Specification, so a client words the Session's lines without parsing its title. The single
Session read (not its live projection) also carries `stepAttempts` for that caller: each agent attempt that
worked in the Session (step, attempt, Task) with `finishedTurnId`, the last Turn of its attempt
journal once the attempt ended, so a client places what the attempt ended with after that Turn. It
is derived from the run's attempt records and journals at read time; nothing new is stored. Only the
latest 50 attempts of a Session are named (only their journals are read), so only those get a
history entry. They are the workflow's, not live activity, and a read costs a workflow open (about
85–110 ms measured with 5–50 attempts of one Task, growing with the Specification's Tasks:
below), so the live stream never reads or carries them: a client
keeps the ones it read and reads the Session again when the subject's workflow projection shows a
change of its execution (an attempt started, ended, taken over, rejected or confirmed, or the next
step started), never on text, tool or Session metadata changes. Once more on opening the Session,
when the first projection shows that the latest attempt's entry belongs in the history but its
finishing Turn is not known yet (the attempt ended after the Session was read). Of overlapping
reads, only the latest one applies.

**What a history entry says** (owner decision 2026-12-09). The entry is the attempt's hand-off
record, built from the subject's workflow history (`GET …/workflow/history`) alone, never from the
projection, so it does not change as the workflow moves on. Each attempt item carries
`transitionTarget` (the step the performed transition leads to, with its title, or the terminal
outcome), resolved by the engine from the run's pinned definition that the history read already
loads (no further read, nothing stored); a transition still waiting for confirmation, or rejected,
has none. Who took the work over is the subject's next history record by sequence when it is an
attempt of that target step (its actor, and the Session its agent record names).

**When a Session reads the projection again** (owner decision 2026-12-09). The Session's notice
reads the subject's workflow projection (`GET …/workflow/actions` of the Specification or the
Task, the Now block's read) on three occasions:

- the owner comes back: the tab becomes visible again, or its visible window takes the focus back.
  That query alone opts in with TanStack Query `refetchOnWindowFocus: 'always'`, whatever its 30 s
  freshness. The application default stays off, so no other query reads on return unless it opts
  in. The application's query client sets TanStack's `focusManager` event listener to
  `visibilitychange` and the window's `focus` and `blur`: a return both announce reads once, and
  losing the focus or hiding the tab reads nothing;
- a Turn starts or ends in the Session;
- a command of the tab invalidates it.

It polls only what ends by itself: a commit being saved, or the commit a next step's start waits
for, every 4 s, never in a hidden tab. Nothing else is polled: not a Session's stopped agent, a
result waiting for Confirm or the next step waiting to be started (they wait for the owner), and not
a step going on in another Session, a Session the workflow moved past or an ended workflow (they are
history here). A read showing the same execution never reads the Session again.

Measured before deciding (real Runtime over HTTP, an Engine project in git with the shipped
definitions, every Task with five ended agent attempts and their journals, the Session naming 50 of
them, 30 reads after 3 warm-ups, Windows development machine; 200 Tasks is the most a
Specification may hold):

| Tasks | Specification projection median / p95 | Task projection median / p95 | Session read with `stepAttempts` median / p95 | fs operations per read (spec / task / Session) | git processes per read |
| ----- | ------------------------------------- | ---------------------------- | --------------------------------------------- | ---------------------------------------------- | ---------------------- |
| 10    | 97 / 106 ms                           | 92 / 111 ms                  | 363 / 385 ms                                  | 802 / 757 / 2948                               | 0                      |
| 100   | 330 / 373 ms                          | 325 / 347 ms                 | 1167 / 1227 ms                                | 1972 / 1927 / 5828                             | 0                      |
| 200   | 632 / 764 ms                          | 602 / 655 ms                 | 2227 / 2357 ms                                | 3272 / 3227 / 9028                             | 0                      |

### D19 — Stop, Return, Take over

Stop cancels the Turn; the claim stays held until the process is proven stopped. Return during a
Turn that may still run records a return request on the attempt and stops the Turn; the finalize
applies it as `returned`. Take over is an owner operation allowed once the last Turn's claim is
settled: the agent attempt ends `taken-over` (a new core outcome) and the owner's attempt of the same
step starts with the same handoff. **Take over commits nothing**: the owner's own finish commits the
workflow state as any owner finish does (with the agent's Task drafts it keeps), and the agent's
declared code changes stay uncommitted until the owner commits them, listed by Close. A Take over or
Return that lands after a Turn was bound but before its claim was admitted refuses that Turn's
admission. A late proposal of a returned or taken-over attempt is `WORKFLOW_ATTEMPT_MISMATCH`.

**Hand to agent** (owner decision 2026-11-24) is the reverse, a separate owner action rather than a
Return or Restart with a reason: from the owner's own active attempt of a step whose executors
include `agent`, it ends that attempt with the core `take-over` (outcome `taken-over`) and starts the
agent's next attempt of the same step in the same change. It is the agent start itself
(`startAgentAttempt` with `expected.handOver`, the Runtime's `agent-execution` route): the same
preconditions (no attempt commit waits, the project not held, the provider's pre-attempt
validation, the owner's workflow state committed first by the owner's commit) and the same journal
and Turn binding. The owner's own work is never handed over: before anything is written or
committed, anything uncommitted in the checkout besides the owner's workflow state of the
Specification refuses `WORKFLOW_OWNER_WORK_UNCOMMITTED` with the paths, since the agent's attempt
commit would otherwise take it as the agent's work. The owner commits or undoes it first. No reason
is asked; the owner's note to the agent is optional, as for Run with agent.

### D20 — Permission allowlist

**Amended** (owner decision 2026-12-26): the web is no part of the allowlist. Every agent, in a step and
in a plain conversation, may search the web, read public pages and
get photographs in every mode without a question. The
project (`sessions.web.enabled`) and the role (`webAccess`) can each switch it off, for every Turn of a
Session of that role; a role whose definition cannot be read has no web. The brief names the web among
what runs without the owner only where the Turn has it, and by what the provider offers. The rules are in
[execution authorities](../ai/provider-boundary.md#execution-authorities).

**Amended** (owner decision 2026-12-29): a write Turn that only plans (Antigravity's Plan, the one Plan mode
with write authority) gets only the reads of its allowlist without a question; every other command is the
owner's to approve, once each. Such a Turn cannot finish its step: the broker refuses the finish, whoever
approved the command. An instruction to the agent is no replacement for either rule. No sandbox is added:
what an approved command does stays with the trust model below.

An agent attempt Turn starts with the archetype's per-provider `permissions.allow`, else the
provider's default (every product CLI command of the command table). Rules are opaque provider
strings validated at load (over-broad rules such as an unrestricted shell or write tools are
refused) and applied only for that Turn, never merged with owner or project permissions. The Claude,
Antigravity and Codex drivers apply an allowlist; any other reports that it was not applied. What each
of them approves and declines is in
[agent step execution](../runtime/agent-step-execution.md).

The Runtime launches Claude with a PATH without empty or relative entries (dropped from the
environment it builds, never from the user's own PATH), so its shell never resolves a bare
`nevo-specflow` against the current directory, and the host-side approval of allowlisted calls is
judged on that PATH.

The host-side approval **fails closed**. At Turn start the Runtime resolves which file a bare
`nevo-specflow` runs on that PATH and binds the trust to its identity: its canonical real path
(links and junctions resolved, the file system's case on Windows), size, modification time and
sha256 (cached by real path, size, modification and status-change time). It is not trusted, and the
owner approves each command, when PATH has an empty or relative entry, a PATH entry lies inside the
Turn's workspace as written or as its real path, the executable is not found or cannot be read, or
its real path lies inside the workspace. Each auto-approval decision resolves the identity again:
a file swapped, a link repointed or a PATH directory created ahead of it during the Turn is not
auto-approved. A Turn without this trust information approves nothing automatically. The reason is
recorded in the Turn once per reason. The re-check narrows, but cannot close, the window between
the decision and the shell running the file; the trust model below applies.

What counts as an allowlisted command (dogfood round 3, 2026-11-25: 0 of 234 prompts matched the
old "one bare call, no shell character" rule, because agents chain calls and quote feedback). The
command is parsed the way the shell splits it (`judgeAgentCliCommand` over `parseAgentShellCommand`,
a strict parser for a small subset of the shell language), never matched as text, and fails closed:

- every simple command is a bare `nevo-specflow` whose command path is allowlisted, joined by `&&`,
  `;`, `|` or new lines (a pipe only into another allowlisted call), and the list may start with
  one `cd <absolute folder>`: no option word (`cd -P`, `-L`, `-e`, `-@`, `--` go to `$HOME`) and no
  relative folder (it follows `CDPATH` and the shell's current folder). An absolute folder is the
  one form `CDPATH` never applies to and that does not depend on the current folder, so it is the
  rule, rather than unsetting `CDPATH` in an environment the agent's shell could change;
- words are literal: plain, single- or double-quoted, escaped; no `$`, variable, command
  substitution, backtick, glob, brace or tilde expansion (an unquoted `~` anywhere, since bash
  expands it after `=` and `:` too), comment, subshell, group, `||`, background `&` or environment
  assignment; no option that retargets the CLI (`--project-root`, `--worktree`, `--workspace-id`,
  `--to-root`);
- redirections are files, `/dev/null`, a descriptor duplicate (`2>&1`) or a here-document with a
  quoted delimiter (its body is literal stdin); here-strings, process substitution, `<>`, `>|`,
  `&>` and `<<-` are refused; a control character or anything the parser cannot read is refused;
- paths, judged by the host as written and as canonical real paths (links and junctions resolved;
  a Git Bash drive path `/c/x` is read as `C:\x`): the `cd` folder is the worktree's root, and so is the
  folder the command starts in (amended 2026-12-29; before, a folder inside the worktree was enough for
  Claude and Antigravity). Git and the CLI take their configuration from the folder they run in;
  output redirections go only into the scratch folder `.nevo/local/scratch/` (never `.git`, its
  hooks or other `.nevo` files); input redirections and the value of every `--…-file` option
  (`--content-file`, `--tasks-file`, `--task-decisions-file`, `--context-file`) lie inside the
  worktree. A relative path is judged only from the leading absolute `cd`: Claude's request does not
  name the current folder, so without one the host refuses it. No path
  word may contain a `..` segment (the kernel follows a link before it applies `..`, so a lexical
  normalisation would judge another folder), the `cd` folder's real path must be the folder as
  written (a folder reached through a link is the owner's call), and a scratch output may not name
  a Windows device (`NUL`, `CON`, `COM1`, …) or an alternate data stream (`a:b`).

The CLI itself does not confine `--…-file` reads in an agent Turn: it has no trusted notion of the
Turn's checkout (the Turn's environment names the broker, not the worktree), and a command the owner
approves may legitimately read elsewhere; the host-side rule above keeps auto-approval inside the
worktree.

The command's trust stays bound to the product CLI identity above. The brief (D13) states the rule
and tells the agent to read and write files with its file tools, which do not prompt.

**The provider's work mode decides shell commands** (owner decision 2026-11-26, superseding the
earlier rule of this ADR that Claude's `auto` mode never approves a Bash command and that every Bash
call reaches the host). A Session or attempt Turn runs in the provider's native mode with the
provider's own permission logic, as in Claude Code: SpecFlow adds no Bash rule (no `ask`, no native
`Bash(...)` allow), so in `auto` Claude's classifier allows ordinary commands itself, `manual` and
`acceptEdits` allow Claude's read-only commands and ask about the rest (`acceptEdits` also accepts
edits), `dontAsk` refuses what would ask, and `plan` has no shell. Only what the provider itself
asks about reaches the host; there the allowlist above approves product CLI command lists (with the
verified CLI identity), and anything else goes to the owner. SpecFlow builds no classifier of its
own. Dogfood round 3 (2026-11-25) had 234 owner approvals, all Bash, in Turns that ran in `auto`:
the launch settings carried `permissions.ask: [Bash]`, which outranks Claude's auto mode. With
Claude 2.1.312 and SpecFlow's launch arguments, a scripted `auto` Turn of twelve typical commands
(`cat`, `grep -rn`, `sed -n`, `git status`/`log`/`diff`, `ls && wc`, `nevo-specflow` lists, a
here-document into the scratch folder, `rm -rf` outside the worktree, `curl`) asked the host twelve
times with that rule and never without it; the classifier ran (`permission_check_status`) and
allowed every one, including the two outside the worktree. In `acceptEdits` the same Turn asked
four times and in `manual` five (the product CLI calls, `rm`, `curl`, and in `manual` the
here-document).

**What Auto delegates to Claude.** In `auto`, every shell command Claude's classifier allows runs
without SpecFlow seeing it first, with the owner's account permissions, as in Claude Code. That
includes commands outside the worktree (measured: `rm -rf` of a folder outside it, `curl`) and
product CLI calls SpecFlow would not approve: the CLI recognises an agent Turn only from its
environment (`NEVO_AGENT_BROKER`, `NEVO_AGENT_CAPABILITY`), so a command that drops those variables
(`env -u NEVO_AGENT_CAPABILITY nevo-specflow …`) or retargets the CLI (`--project-root …`) runs as
the owner's local CLI, without the broker's scope check. Auto therefore does not keep a Turn inside
its scope; the classifier's judgement is what the owner chose with the mode. (Mitigation is an open
owner question.)

**What SpecFlow still guarantees, in every mode:** a product CLI write that carries the Turn's
capability goes through the broker and its server-side scope (D11); a shell command that reaches
the host (Claude asked) is approved automatically only by the allowlist above, inside the worktree
and with the verified CLI identity, else by the owner; Claude's `--restricted` keeps its file tools
inside the working directories; setting sources stay off, so no owner or project permission is
merged; the attribution checks (D14) judge what changed in the checkout at finish. Every tool call
appears in the Turn's Work history, and a call the owner answered carries its permission entry.
Which calls Claude's mode decided, and which the allowlist approved, is **not recorded per call**:
the allowlist note is a separate commentary item without the tool call's id, so no client may
present it as the decision of a particular row.

### D23 — The owner talks to an open attempt from its Session (owner decision 2026-11-27)

**Supersedes** the rule of this PR that refused an owner message in the Session of an open agent
attempt (`TURN_CONFLICT`, reason `agent-attempt-open`, the Session's `ownerMessageHold`) and pointed
the owner to Continue with a note or Take over. The owner talks to the agent the way Claude Code
works: at any time, in the Session, and the message is part of the **same attempt**, with its scope,
permissions, journal and baseline. Owner review 2026-11-30 accepted the Stop, restart and attempt-end
rules below and named the states.

- **Prevented at the boundary.** Start a Turn (`POST /api/sessions/:id/turns`) in the Session an
  open attempt works in never starts a separate chat Turn (that Turn had a narrower scope, could not
  finish the step and broke Continue's baseline): the Runtime routes the message to the attempt. It
  fails closed: an attempt works only in a Session of its own Specification (the Turn is refused
  `WORKFLOW_STATE_CORRUPT` otherwise), and a message for an attempt, or in a Session an attempt
  worked in, that this Runtime cannot route (no home Specification, agent execution off) is refused
  (`TURN_CONFLICT`, `agent-attempt-closed`), never turned into an ordinary Turn. A message carries the
  attempt the owner wrote to (`StartTurn.agentAttempt`, from `SessionInfo.agentAttempt` while
  `open`); if that attempt ended meanwhile it is refused the same way and nothing is sent. A message
  that names another agent, model, effort or work mode is refused (`SESSION_INPUT_INVALID`). After
  the attempt ended, the Session takes ordinary Turns again (D11b).
- **States: Queued, Delivered, Not delivered** (owner, 2026-11-30), never read or unread: nothing
  proves the model acted on a message. **Delivered** is the moment the provider took the message into
  the agent's conversation: for a running Claude Turn, when Claude echoes it with the uuid SpecFlow
  gave it (`isReplay`, `--replay-user-messages`); for a Continue, when the Turn whose request carries
  it is bound. **Queued**: recorded, not delivered yet. **Not delivered**: the attempt ended first.
- **Recorded first.** Every owner message is recorded on the attempt's journal before it reaches
  the agent (`ownerMessages`: `queued`, `sent` to a running Turn, `delivered`), idempotent by a
  message id derived from the request id. The journal write is a local annotation under the
  workflow's `serialize` section: no claim admission, nothing the attempt commits. At most 40
  messages per attempt, each at most `AGENT_OWNER_NOTE_MAX_LENGTH` characters.
- **Agent working (its Turn runs): delivered mid-Turn.** The message is written into the running
  Turn (`ProviderOperation.input`, drivers with `supportsTurnInput`). Claude's stream-json input
  takes user messages during a Turn (measured with Claude 2.1.312 and SpecFlow's argv: a message
  written while a Bash call ran was taken after its result and changed the same Turn's answer; one
  `result`). A message Claude takes only after a result runs on in the same process as one more
  result of the same Turn (measured: a second `system/init` and `result`); the driver ends the Turn
  only once every message it wrote was echoed. A repeated echo of the same uuid is the same delivery.
- **Delivery is provable from the store.** The echo becomes the owner's `request` entry in the
  Session's conversation whose id is the message id (`delivery: delivered`), committed **before** the
  journal records `delivered`. Whenever a Turn ended with a message still `sent`, the Runtime
  reconciles it against that entry (the Composer's read, any message, every Continue): one the
  conversation recorded is `delivered`, so a restart between the two records never sends it again.
  **Remaining window, at least once:** if the Runtime stops after Claude took a message but before
  the echo's entry was committed (Claude echoes it at once; the window is the store write), the
  message counts as not delivered and the next Continue carries it again. Reading Claude's own
  session transcript would close it; that is not done.
- **Turn ending, or no live input: queued.** A message the running Turn no longer takes (it is
  ending), or a provider without live input, stays `queued`. Once that Turn ended in this process
  (not by Stop or Return), the attempt continues with the queued messages (a Continue whose request
  id derives from the first message, so it starts once). If that continuation is refused (a changed
  baseline, a busy project, an execution limit), the refusal is recorded on the journal
  (`continueRefusal`, cleared when a Turn is bound) and the Composer says it beside the queued
  messages with what to do; they wait for the owner's Continue.
- **Outcome unknown: no message** (owner decision 2026-12-02). While the attempt's Turn is
  `unknown` (its Session's Turn, or its execution claim, cannot tell whether the agent still runs),
  it is not a waiting state: a message could neither be written into a Turn that may have ended nor
  queued behind one that may never end. The Runtime refuses it before anything is recorded
  (`TURN_CONFLICT`, reason `agent-outcome-unknown`): nothing is recorded, queued or continued, and
  there is no queue for this state. Continue is refused the same way (the agent option
  `checkout-busy`, its detail saying to check the outcome first). The owner checks the outcome
  (reconcile, `Check outcome`) and then sends; the Session's `capabilities.message` is false
  meanwhile, and the Composer keeps what the owner types. By state: **running**, a message is
  delivered or queued as above; **unknown**, sending is refused; **interrupted with the process
  stopped**, the message is Continue's note; **completed**, the message starts a new Turn of the
  attempt's continuation (below). A message queued while the Turn ran, before it became unknown,
  stays queued: it is listed among the attempt's messages, never continues by itself while the
  outcome is unknown (a Turn that becomes unknown is stopped, so the automatic continuation does not
  run), and the owner's next explicit Continue (or message) after the check carries it. **Known
  window:** the in-memory per-Session lock does not cover the Turn's own running → unknown
  transition (`managed-invocation.ts`), so a Send racing it can still end as one such queued
  message. The refusal applies the same when only the execution claim is unknown and the Session's
  Turn is not: the Session then shows no unknown-outcome alert and offers Send, the Runtime refuses
  it, and the refusal points to **Check outcome** in the specification's Now, where that claim is
  checked.
- **Agent stopped or waiting (no Turn runs): the continuation.** The message is Continue's note,
  through the Continue-with-note path with the same request, journal and baseline rules; the
  explicit Continue in Now is unchanged. A Continue the attempt refuses refuses the message
  (`TURN_CONFLICT`, reason `agent-attempt-refused`, the workflow's sentence as its message, and `details.agent`, why the
  agent cannot continue, when the refusal says it). A
  Continue carries queued messages (and sent ones the ended Turn did not deliver) in order, after
  the brief, each recorded as the owner's own delivered entry. A queued message records the Session
  work mode selected when it was sent. One continuation carries the oldest pending group that shares
  a mode; messages with another selected mode remain queued for the next continuation. The Engine
  records carried messages `delivered` in the same journal write as the Turn's binding, so retry and
  recovery retain the selected mode.
- **Stop, restart and attempt end** (accepted by the owner, 2026-11-30). A Stop or a Runtime restart
  never continues by itself: queued messages stay queued and the next Continue (explicit or a new
  message) carries them. The end of the attempt (finished, returned, taken over) ends delivery: its
  queued messages are **Not delivered**, shown so in the Session (`agentAttempt.open: false`) and the
  history. A result that waits for the owner's Confirm (D17) lists them (`notDelivered` on the
  `awaiting-confirmation` position) and offers to send them back with Reject: they become the
  feedback the step's next attempt starts with.
- **History.** Each owner message is an `owner-message` event of the attempt (`note`; `delivery`
  `queued` or `not-delivered` while not delivered); the Activity history lists it with the Continue
  notes.
- **One meaning, however it arrives** (owner decision 2026-12-02, M1). An owner message is an
  instruction from the owner whether it is written into a running Turn, queued, carried into a
  Continue or sent as a Continue's note, and so is an answer the owner gave to the agent's question
  that never reached it. Written into a running Turn it arrives as the owner's own message. Carried
  in a Turn's request, after the brief, it is never in an untrusted fence: the messages are one
  section "Messages from the owner (instructions, in order)", each numbered, labelled by how it
  reached the agent (written while it could not read it, or sent with this request) and quoted, in
  the order sent with the note last. Undelivered answers are "Answers the owner gave before your
  Turn ended": the agent's own question ("Your question:") and the labels of the options the owner
  chose among those the agent offered stay the agent's words; only what the owner typed is quoted as
  an instruction. The origin and the order stay visible, and documents, tool
  output and every other text that is not the owner's stay fenced as data.
- **Take over stays a separate, explicit action** (D19).

### D24 — An agent asks the owner to change its own Task (owner decision 2026-12-26)

An agent whose Task text is wrong used to write a decision request or fail its step, for a change that was
often a formality. Now it asks for permission, as it does for a command, and works on after the answer.

- **What it asks.** `tasks propose-change` names its own Task, the whole new `task.md`, the revision it read
  and why. Only an attempt of a Task whose step does not declare `taskScope: edit` has the command. It changes
  nothing: the proposal is kept in the attempt's journal (`taskChanges`), at most one open. A newer one replaces
  it. A change of another Task is still a note or a decision request.
- **Who answers.** A person with `spec.manage`, by **Allow** or **Deny**. The command itself is on the
  allowlist, because it only asks. No work mode, allowlist, Session right or automation answers it.
- **What is written.** One Engine operation writes exactly the proposed text, and only over the text it was
  proposed for. If the text changed meanwhile, nothing is written and the change is `outdated`. An answer for an
  attempt that ended is refused. The text is the work of the agent's Turn, so the attempt commit (D15) takes it.
  With automatic commits off it holds nobody up afterwards.
- **How the agent goes on.** The answer reaches it as a message of the owner (D23). A running Turn takes it, or
  it is queued to the end of that Turn. A Turn that the agent ended itself is continued in the same Session.
  After a Turn that was stopped or interrupted (by a restart too) the answer waits for the owner's Continue.
- **No waiting command.** The brief tells the agent to end its Turn after it asked. A command that waits for
  the owner does not work with every provider: Claude lets a command run 10 minutes at most, Antigravity moves
  it to the background after 30 seconds, and Codex polls it in its own way.
- **Until the answer** the agent counts as asking the owner, also after its Turn ended, so automation waits
  ([ADR 0042](0042-automation-of-a-specification.md)).
- **No answer.** When the attempt ends first, whether the agent finished it or the owner took it over, returned
  it or interrupted it, the change is `closed` and the proposed text stays as an ordinary note of the
  Specification. A text too long for a note is cut there, and the note says so.
- **In the conversation** the answer is marked as one (`origin.kind: specflow-task-change-answer`, with the
  answer), so it is never shown as words the owner wrote, also after later attempts of the Session.

### D22 — Create can start the first step with an agent (supersedes dogfood D5)

Create with an agent (owner, 2026-11-26) is one request, not two UI calls. `POST /api/specs` may
carry `firstStep: { run: 'agent', provider, model?, effort? }`: "then run the first step with this
agent". The Runtime, not the open page, owns the start, so leaving the page is safe. This replaces
dogfood decision D5 ("the UI chains Create and Run with agent"), under which only the open Create
page could make the second call.

- **Admission, before anything is written.** The caller also needs project-wide `spec.manage` (the
  Specification has no id yet), and the archetype's first workflow step (its workflow's entry
  step, `ArchetypeInfo.firstStep`) must be one an agent may do; otherwise 403, or 400
  `CREATE_OPERATION_INVALID`. A retry of the operation must carry the same intent, or none when the
  first request had none (409 `CREATE_CONFLICT`).
- **The intent is stored with who asked.** The Runtime writes it under
  `<stateRoot>/runtime/create-first-step/<operationId>.json` (never committed) before the Engine
  Create begins: the agent choice, the step, and the principal the start runs as. The settled
  result is recorded in the same record, so the inspection and the operations list show it after a
  restart.
- **The start.** After the Create completes, the Runtime calls agent step execution for the new
  Specification as the stored principal, with `expected.step` the first step and a request id
  derived from the operation id, so a replay or a resumed start never starts a second attempt. One
  start per operation runs at a time in a process.
- **Restart.** A Runtime startup step (once the server listens, in the background) starts every
  intent whose Create completed while no start was made, and drops intents whose Create never
  reserved anything. An unfinished Create's intent waits for that Create's own retry, which settles
  it on completion.
  The resumed start runs as the stored principal without checking again that it may still manage
  the project: the asker was admitted when the intent was stored, and access is the configured
  authentication mode (see below), so a revoked grant does not stop a start already asked for.
- **Final only for a real answer.** A start made, or a refusal that is about the agent, the step or
  the checkout, is recorded as the result. A failure that may pass (the Session store unavailable,
  an unexpected error, the Runtime shutting down) is retried in the process a few times and then
  left pending, so the startup step makes it after the next start.
- **Judged against what the providers say (dogfood 4b, B1).** A start, the resumed one included, is
  made only once the agents' providers answered their first readiness check (`FirstStepStarter.ready`:
  the Session coordinator's first catalogue read), and the startup step runs only after the server
  listens. Before that the provider's readiness is `unknown` and the start was refused
  `provider-not-ready` and recorded as final: a restart during the agent start after Create left a
  Specification whose agent never started although the agent was available. A
  `provider-not-ready` refusal is still retried in the process (the same bounded retries); only one
  that outlasts them is recorded. The intent of a Create that was
  definitely refused is dropped with it; pending intents of Creates that never completed are pruned
  after 30 days.
- **Result.** The operation reports `in-progress` until the start is settled; the completed result
  carries `firstStep`: `started` (Session and attempt) or `not-started` (the refusal code, always
  `detail`, the reason in words, the time `at` and, when the refusal is about the agent or the
  checkout, its agent option). A refused start never undoes the Create: the Specification exists
  and Run with agent, a new request, is the way on. The refusal is also said where the owner looks
  later: the Specification's actions projection carries it as `firstStepNotStarted` while the run
  has not started (Now says the agent did not start, why, and that nothing was started), and the
  Activity history has a `first_step_not_started` event.

### Access is the configured authentication mode (D21 superseded)

Owner routes are protected by the configured authentication mode only (IdP, password, `none`); no
owner credential, device pairing, CSRF or owner header is added. In mode `none` the host knowingly
chose no authentication (for example behind a tunnel) and owns that risk: any local process, the
agent included, can call owner routes. Agent step execution works in every mode. The provider
environment never receives the user's login session or any credential the Runtime issues.

### Where per-attempt data lives

The attempt record's opaque `hostData` (neutral core) holds the binding: the attempt id, the
workspace, the context digest and the launch. The Turn bindings, the proposal and its refusal, the
last dirty set, the return request, the take-over, the confirmation state and the post actions are a
local journal under `<stateRoot>/engine/operations/agent-attempt/`, never committed, so a refused
proposal is never part of the Specification's history.

**Unknown provider output (owner, 2026-12-01).** A frame type or `system` subtype the Claude adapter
does not know never ends a Turn: it is ignored before anything reads it (no correlation, no
deduplication, no effect), the Turn says once per kind that it was ignored (a `warning` notice in
the conversation, naming only the kind) and the Runtime logs a warning with the kind, never the
content. This holds at any point of the Turn, before `system/init` too. Claude adds frames over
time (2.1.312 began sending `command_lifecycle` before `system/init`, which ended every Turn), and a
new frame must never break every run. Strictness stays where SpecFlow acts: initialization, tool
calls and results, permission requests and questions, the user echo and the result are validated as
before and a malformed one ends the Turn; invalid JSON or a broken stream still ends it; background
work (`system/task_started` and its progress) is known and refused. `command_lifecycle` is listed as
known and harmless, so it is ignored without a warning.

**Codex, and calls to tools a Turn does not have (owner, 2026-12-23).** The same rule holds for Codex:
an unknown notification or item type is ignored and logged by name, once per Turn. The conversation
shows a warning only for one that may bear on the result, such as an unknown item type. Server requests, thread and Turn identity, the terminal result and the size
bounds stay strict. A Claude call to a tool outside the Turn's list no longer ends the Turn, because
Claude refuses it itself; only a result that is not Claude's own refusal does. Antigravity's
frames stay strict. For all three, SpecFlow's own stop over refused output settles the Turn as
interrupted once the process tree is proven ended, and the Turn records who ended the process.

## Trust model and its limits

This is a cooperative protocol, not containment.

- The native agent keeps the OS user's write access. Any process of the same OS user can read the
  capability from the agent's environment, read the claim journals, or bypass the CLI; every child
  process of the agent (installers, test runners) carries the Turn's scope.
- What is enforced: the claim keeps every other Engine writer out; the broker admits only the Turn's
  scope while the Turn runs; owner routes refuse what the configured authentication refuses; the
  finish judges the real checkout, so a write past the Engine is detected, not trusted.
- **Windows.** The pipe has Node's default security: full control for the creating user, SYSTEM and
  Administrators, read for everyone else, which cannot send a request. Pipe names can be listed by
  any local user, so the random name hides nothing; every request still needs the capability.
- **Mode `none`.** Owner protection is absent by the host's choice; that is documented, not a defect.
- Stronger separation needs OS user separation or a sandbox, outside this decision.

## Consequences

- An agent can run a step end to end: write documents, Task drafts and code, and propose its result;
  the owner sees one committed attempt or an unresolved attempt with everything it produced.
- At most one agent execution runs per project (the claim stays project-wide); parallel Task
  worktrees need containment first (plan 06, F08). Superseded by
  [ADR 0028](0028-agent-executions-scoped-to-their-checkout.md): the claim is the checkout's, so
  agents of Specifications in different worktrees run concurrently.
- An agent's writes through the broker never approve: approvals wait for the owner's Confirm. This
  is not a guarantee in Auto: a command Claude's classifier allows can drop the Turn's variables or
  retarget the CLI and run as the owner's local CLI, outside the broker's scope (D20). The claim
  still refuses such writes to the agent's own Specification while its Turn runs, but since
  [ADR 0028](0028-agent-executions-scoped-to-their-checkout.md) not to a Specification in another
  checkout. Mitigation is an open owner question, proposed in
  [agent access policy](../../ideas/specflow-runtime/agent-access-policy.md).
- With Git off, no attribution check runs and nothing is committed.
- The broker, the capability registry and the finalize are new crash boundaries, each covered by
  replay from durable state (see [agent step execution](../runtime/agent-step-execution.md)).
- Not addressed: a Turn lost on a long tool call (B2, a Session driver defect), unattended
  continuation (F01), step events in the Specification Activity history, an MCP transport over the
  same broker.

## Rejected

- **A delegated claim file** the agent's CLI presents: any reader of the file holds the claim.
- **Releasing the claim for each CLI call**: breaks exclusion of other writers.
- **A loopback TCP broker**: every local user can connect; a per-user socket or pipe cannot be.
- **Native ACL code for the Windows pipe** (FFI): more native code for little gain while the
  capability authenticates every request.
- **Applying the finish during the Turn**, or deriving the result from the last message.
- **Committing only with auto-commit on**, letting the agent commit with Git itself, or a mandatory
  Accept step per agent step.
- **Device pairing and an owner credential on owner routes** (former D21): the configured
  authentication mode is the owner's choice; pairing added a second credential layer and, in mode
  `none`, protected nothing the host had not chosen to leave open. The draft is kept on the remote
  branch `draft/device-pairing`.
- **Committing the agent's work at Confirm** instead of at finish: a Reject would leave agent work
  uncommitted.
- **Refusing owner messages during an open attempt** (this PR's earlier rule, superseded by D23):
  the owner could not give the agent a hint while it worked; an owner Turn in the Session had run
  outside the attempt, which is what the rule had prevented, and D23 prevents it by routing the
  message to the attempt instead.
- **Stopping and restarting the agent to deliver a mid-Turn message**: Claude takes the message
  natively; a restart would lose the Turn's progress.
