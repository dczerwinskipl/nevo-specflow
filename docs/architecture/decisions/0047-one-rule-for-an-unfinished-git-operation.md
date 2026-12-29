---
id: adr.0047-one-rule-for-an-unfinished-git-operation
type: adr
title: An unfinished Git operation in a checkout holds agents, commits and Close by one rule
status: current
date: 2026-12-27
scope: specflow
areas: [workflow, runtime, ui]
tags: [git, merge, rebase, cherry-pick, revert, checkout, admission, agents]
summary: >
  While a merge, rebase, cherry-pick or revert is unfinished in a checkout, no agent that can write
  starts there, nothing is committed and no Close runs. The Engine decides it in one place and checks
  a start twice. Ordinary Sessions answer read-only. The resolver of SpecFlow's own branch update is
  the exception.
related:
  - adr.0018-engine-commit-policy-and-manual-commit
  - adr.0028-agent-executions-scoped-to-their-checkout
  - adr.0038-specification-branch-update
  - architecture.runtime.workspace-execution-claims
  - architecture.runtime.agent-step-execution
  - architecture.runtime.automation
  - product.specflow.ui.workflow-execution
---

# 0047 — An unfinished Git operation in a checkout holds agents, commits and Close by one rule

## Status

Current. It adds one check to the admission of
[ADR 0028](0028-agent-executions-scoped-to-their-checkout.md) and amends the
[branch update](0038-specification-branch-update.md) with the same rule for operations SpecFlow did not
start.

## Context

Git refuses an ordinary commit in the middle of a merge or a rebase. An agent started in such a checkout
works, and its commit fails afterwards. The working tree can be clean in the middle of an operation, so
the check for uncommitted files does not notice it. The screens each compared the kind of the operation
themselves, only for a merge, and offered actions the Engine then refused.

## Decision

1. **One rule in the Engine.** `unfinishedGitOperationOf` (`specs/coordination/git-operation.ts`) says
   whether a checkout is in the middle of a merge, a rebase, a cherry-pick, a revert or another operation
   (`other`, such as `git am`), and whether SpecFlow or Git started it. The number of changed files does
   not matter. It reads the checkout's Git directory and starts no Git process. With Git off there is no
   rule. A branch update whose journal cannot be read counts as SpecFlow's own.
2. **What waits.** Every start of an agent that can write, every commit, the workflow writes that SpecFlow
   commits by itself, interrupting an attempt or confirming a suspension whatever happens to the work, and
   Close. Reading stays available, and so does working by hand without automatic commits.
3. **Two checks of a start.** `admitAgentTurn` refuses first, before an attempt or a commit is written.
   `admitWorkspaceExecution` checks again under the project control lock, before the claim is published. It
   also covers Turns without an attempt, such as a decision that is carried out.
4. **The exception.** The agent that resolves the conflicts of SpecFlow's own branch update is admitted. Its
   claim proves that it is the current resolver of that update.
5. **Crash settlement.** A Turn that a crash left before its admission is admitted only to be abandoned
   (`startsNoAgent`). No agent starts, so the rule does not apply to it.
6. **Ordinary Sessions answer read-only** while the operation lasts. The Engine's rule causes it for each
   Turn. The Session's own mode and the person's choice do not change. A provider without a read-only mode
   and a message to an open attempt are refused.
7. **The Git state names what waits** (`waits`, with a reason per action, and `operation`). Clients read it
   and do not derive it from the kind of the operation. The same holds for the other reasons, an agent at
   work and SpecFlow's own commits included ([ADR 0029](0029-owner-commit-of-checkout-files.md), decision 1).
8. **Nothing is kept from the records of an operation.** The working tree can hold older records, records with
   conflict markers or none. Whatever runs in the background and stores what it reads asks the rule first and
   leaves its data as it is: automation waits and refuses a change that would read the workflow, the list of
   uncommitted changes drops no entry (a rebase can have the changes stashed), and the marks of Sessions that
   wait for an answer about their Task stay after a restart. `specificationGitOperationOf` finds the checkout in the
   workspace registry, not through the Specification. A Git policy that cannot be read during an operation counts
   as Git on.
9. **The commit of a finished attempt waits and is then made by itself.** It belongs to the attempt commit
   ([ADR 0026, D15](0026-agent-step-execution.md#d15--one-attempt-commit-at-finish)), not to automation, so it is
   the same for an attempt started by hand. The commit is not tried during the operation. It stays `pending` under
   its own operation id, and the attempt's journal keeps what it commits (`waited`): the branch, HEAD, and the files
   SpecFlow saved with their content. The agent's other files are recorded with theirs already. The Runtime runs
   the commit again every minute while one waits, and after a restart. No agent is started.
   When the operation ended, the commit is made only on the same branch, only while every file has the recorded
   content, and only where HEAD still has the version of each file it had at the beginning, or the agent's.
   Anything else is an ordinary failed commit that the owner decides on. A second operation before that changes
   nothing of what was recorded. Retry commit is refused during an operation.

SpecFlow never finishes or aborts an operation it did not start.

## Consequences

- An operation can start in a terminal after a Turn was admitted. That Turn may finish. Its commit waits for
  the end of the operation, and the next start is refused.
- `git add -A` followed by `git merge --abort` removes the agent's uncommitted files. SpecFlow notices it and
  restores nothing.
- The owner may commit the agent's files with the merge. Unchanged, they end the commit without a second one. With a
  change by the owner the commit fails once, and Retry commit ends it when every file equals HEAD.
- An operation that starts between the first and the last check of a commit fails that commit. When the Runtime stops before
  the first check and the whole operation takes place meanwhile, nothing was recorded, and only the content and
  the branch are compared.
- An edit of the same file between the last check and `git commit` still gets into the commit, as in every commit
  SpecFlow makes. It is detected afterwards.
- An operation that starts between the two checks of an automated start ends it with `start-refused`, which
  the owner continues. An operation that was there before is only waited for.
- Screens still read the records as they are in the working tree, so during a rebase they can show an older state
  or no Specification.
- A project configuration that is older in the working tree and has Git off there switches the rule off until the
  operation goes on.
- The Turn of an agent that already worked is finalized from the working tree also during an operation. Git
  refuses a rebase while the attempt has uncommitted files, so this concerns only a rebase with `--autostash`.
- An agent the owner runs in their own terminal is outside SpecFlow and is not held.
- Restoring secured work is not guarded by this rule.
