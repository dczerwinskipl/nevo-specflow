# Update a Specification branch from its integration branch (#264): design

Status: proposal for owner acceptance. Read against `origin/main` at `8429a7f3c`. No implementation, no mock.
Open decisions are in `questions.md`; this document states the recommended option for each.

## 0. Summary

- **Update branch** merges the local integration branch into the branch of the Specification's checkout,
  in that checkout, with `git merge --no-ff --no-commit`, then the Engine commits it. SHAs are preserved; nothing is
  rebased, fetched or pushed.
- **Strategy and conflict resolution are separate.** The Engine always runs the same merge. It always concludes the merge itself, on success or on the owner's Continue.
  Who edits the conflicted files (the owner locally, or an agent) does not change the operation.
- **A clean update needs no agent.** It finishes in one request.
- **Conflicts** leave the checkout in Git's own mid-merge state, so IDE merge tools work. The Engine keeps a durable
  journal (`conflicts` stage) until Continue or Abort.
- **Resolve with agent** works with today's Session mechanism. It is an ordinary Specification-associated Session Turn
  without an attempt (ADR 0026 D11b), not a workflow step. It needs four small changes (section 3.3) and no new Session kind.
- **Squash-merged upstream.** Normal updates use Git's merge base. One recorded fact supports another base: the
  commit the Specification started from, which is the parent of its Create commit. The owner can use it as the base by
  asserting that the integration branch already contains that work. The assertion is recorded in history as a bridge
  commit. Every other squash case is refused with an explanation and a manual recipe.
- One PR (section 7).

## 1. Scenarios

"New?" says whether the scenario needs a mechanism that does not exist today.

| #   | Scenario                                                                                           | What the user wants                  | What happens                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | New?               |
| --- | -------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| S1  | Up to date: the integration tip is an ancestor of HEAD                                             | Know there is nothing to do          | Repository shows "Up to date with `main`". Update is not offered.                                                                                                                                                                                                                                                                                                                                                                                                                                 | Read only          |
| S2  | Clean update: behind, no conflicts                                                                 | Bring in `main`                      | Preconditions pass. The journal runs `reserved → merge-initiated → merged-clean → commit-initiated → completed` in one request. Result: one merge commit with trailers (section 2.5).                                                                                                                                                                                                                                                                                                             | Yes: the operation |
| S3  | Conflicts, resolved locally                                                                        | Fix them in the IDE or terminal      | The merge stops with Git's conflict state (`MERGE_HEAD`, unmerged index). The journal moves to `conflicts` and pins the conflict set C. Repository shows N conflicts. The owner edits files and may `git add` them. Continue runs the checks in 2.4, stages exactly C plus any paths the owner includes explicitly, and commits.                                                                                                                                                                  | Uses S2            |
| S4  | Conflicts, resolved with an agent                                                                  | Have an agent resolve and verify     | The owner picks a Session (new or existing, associated with the Specification). The Engine records it as the resolver. SpecFlow sends the resolution brief as the Turn's message. The agent edits files and runs build and tests. The owner reviews, then presses Continue (as in S3).                                                                                                                                                                                                            | Small (3.3)        |
| S5  | Abort                                                                                              | Return to before the update          | Allowed while no Turn is running. Runs `git merge --abort` and verifies HEAD = H and no `MERGE_HEAD` → `aborted`. Untracked files left over from resolution are listed, never deleted. If resolution edits exist, Abort needs explicit confirmation (`--yes` / `confirmDestructive`).                                                                                                                                                                                                             | Uses S2            |
| S6  | Crash at a journal stage                                                                           | Never lose or misjudge the merge     | See 2.3. Every stage has positive-evidence recovery. Anything ambiguous becomes `recovery-required`, with the facts and the owner's options.                                                                                                                                                                                                                                                                                                                                                      | Uses S2            |
| S7  | Dirty checkout                                                                                     | Not lose or mix work (#259)          | Refused before anything starts. Reuses the `uncommitted-changes` blocker: paths, scope, and failed attempts' paths. Remedy: commit from the Commit panel, or stash the files yourself. Uncommitted files are never swept into the merge. Pending auto-commit document batches of the checkout are flushed first, because they are SpecFlow's own saves and the policy commits them anyway.                                                                                                        | Reuse              |
| S8  | Agent Turn running, or an unresolved agent attempt in the checkout                                 | Not change the ground under an agent | Refused. A running or `unknown` claim gives `RESOURCE_CONFLICT` with the existing `agentTurnClaimMessage`. An open attempt, a commit pending or failed, or a held suspension gives `BRANCH_UPDATE_BLOCKED`, naming the attempt and its remedy (finish, interrupt, take over, retry commit, decide).                                                                                                                                                                                               | Reuse              |
| S9  | Held suspension                                                                                    | Same                                 | Blocked (S8). Its files are dirty and it holds them for the owner's decision.                                                                                                                                                                                                                                                                                                                                                                                                                     | Reuse              |
| S10 | Stashed (set-aside) or discarded agent work exists                                                 | Keep it restorable                   | Allowed. The preview names each stash whose Restore the update would break: its files are changed by the incoming side, so Restore tier B (ADR 0037 §8) would be refused. Those need confirmation. Q4                                                                                                                                                                                                                                                                                             | Read only          |
| S11 | Owner's own `git stash` entries                                                                    | —                                    | Ignored. They are outside the checkout state and SpecFlow does not read them.                                                                                                                                                                                                                                                                                                                                                                                                                     | No                 |
| S12 | Close, Create, manual commit or another update running on this checkout or branch                  | No interleaving                      | `RESOURCE_CONFLICT` from the claim sources. The update journal becomes one more claim source. While an update is unsettled, Close also refuses (its preflight already refuses `git-operation-in-progress`, `preflight.ts:136`).                                                                                                                                                                                                                                                                   | Claim source       |
| S13 | Own linked worktree                                                                                | Typical case                         | Merge in the worktree. The integration branch is only read as a ref, so its checkout (primary or pinned destination) is untouched and needs no claim.                                                                                                                                                                                                                                                                                                                                             | —                  |
| S14 | Shared linked worktree (several Specifications)                                                    | Update the shared branch             | Same operation. Preconditions cover every occupant. The preview lists the other Specifications it also updates.                                                                                                                                                                                                                                                                                                                                                                                   | —                  |
| S15 | Specification in the primary checkout, on a feature branch                                         | Update that branch                   | Allowed. The preview also says the update changes Project Home: `.nevo/config.yaml` and definitions under `.nevo/`. A changed workflow makes pinned runs fail closed with `definition-changed` (existing). Q5                                                                                                                                                                                                                                                                                     | Read only          |
| S16 | Primary checkout on the integration branch itself                                                  | —                                    | "This Specification is on `main`; there is nothing to update from." No action.                                                                                                                                                                                                                                                                                                                                                                                                                    | —                  |
| S17 | Integration branch not configured                                                                  | Pick one                             | Refused with the existing `integration-target-missing` blocker (candidates, never `main` assumed, `close.ts:265-306`).                                                                                                                                                                                                                                                                                                                                                                            | Reuse              |
| S18 | Integration branch configured but no local ref                                                     | —                                    | `BRANCH_UPDATE_INTEGRATION_NOT_FOUND`: "There is no local branch `main`. SpecFlow does not fetch; create or pull it."                                                                                                                                                                                                                                                                                                                                                                             | —                  |
| S19 | Spec branch protected (`git.commits` patterns)                                                     | —                                    | `BRANCH_PROTECTED`, as for every Engine commit (ADR 0013).                                                                                                                                                                                                                                                                                                                                                                                                                                        | Reuse              |
| S20 | Integration branch protected, push expected                                                        | Get the PR updated                   | Not relevant: the integration branch is only read. After the update: "Local branch updated. Push it to update its pull request." No push (ADR 0016/0018).                                                                                                                                                                                                                                                                                                                                         | —                  |
| S21 | Upstream squash-merged the work this Specification started from (dogfood #245/#246 after #169)     | A clean update                       | The start commit F (parent of the Create commit, see 1.1) is not an ancestor of the integration tip, and the branch has not merged the integration branch since it started. The preview offers "Update from start point" next to the normal update and shows, for each base, how many files changed on both sides. Choosing it is the owner's assertion that the integration branch contains F's work. The Engine records that assertion as a bridge commit (1.1) and then runs the normal merge. | Bridge commit      |
| S22 | Upstream squash-merged this branch's own earlier work (a mid-way PR squash)                        | —                                    | Refused for start-point mode. No SpecFlow record names the commit that was squashed. The normal update stays available. The refusal explains the case and gives a manual recipe.                                                                                                                                                                                                                                                                                                                  | No                 |
| S23 | No Create commit found (older Specification, Create in an existing checkout, detached base)        | —                                    | Start-point mode is unavailable, with the reason. The normal update stays available.                                                                                                                                                                                                                                                                                                                                                                                                              | No                 |
| S24 | Integration side changed this Specification's own records (`specs/active/<slug>/…` of an occupant) | —                                    | `BRANCH_UPDATE_SPEC_RECORDS_CHANGED` before merging, naming the paths. SpecFlow does not merge its own execution state.                                                                                                                                                                                                                                                                                                                                                                           | Check              |
| S25 | Owner or agent commits or aborts the merge with plain Git                                          | —                                    | Reconciled by evidence. HEAD has parents (H, T′) and no `MERGE_HEAD` → `completed` with outcome `concluded-outside`. HEAD = H, no `MERGE_HEAD`, clean → `aborted` with outcome `aborted-outside`. Anything else → `recovery-required`.                                                                                                                                                                                                                                                            | Small              |
| S26 | Runtime restart, provider crash or usage limit during `conflicts`                                  | Keep the merge known                 | The journal is Engine state, so nothing is lost. The Turn's claim is settled by the existing native-stop recovery. Repository still shows the conflicts. Continue and Abort work once no claim is running (section 3.5).                                                                                                                                                                                                                                                                          | Reuse              |

### 1.1 Squash-merged upstream: recorded facts

| Fact                                                                                                            | Where                               | Durable?                                                              | Used for                                                                 |
| --------------------------------------------------------------------------------------------------------------- | ----------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Create commit `spec(create): <slug>`, trailers `Nevo-Kind: specification-create`, `Nevo-Spec`, `Nevo-Operation` | Git, `create/git/commit.ts:24-34`   | Yes                                                                   | Its first parent is the start commit F, for a Create into a new worktree |
| `startedFrom`, `branch` of a linked workspace                                                                   | registry, `registry/types.ts:49-60` | Yes; absent on older workspaces                                       | Named in the preview ("started from `feat/x`")                           |
| Create journal `target.baseCommit`                                                                              | Engine state                        | Settled journals are removed after 7 days (`durable/retention.ts:20`) | Not used                                                                 |
| Close journals of other Specifications                                                                          | Engine state                        | 7 days                                                                | Not used                                                                 |
| GitHub squash commit message (PR number)                                                                        | Git                                 | Yes, but a heuristic                                                  | Not used (owner rule)                                                    |

The decision rule is deterministic and uses no guessing:

1. Find the newest commit on the branch's first-parent history with `Nevo-Kind: specification-create` and `Nevo-Spec: <id>`.
   Its parent is F. If none is found → S23.
2. `git merge-base --is-ancestor F <T>`. If true, the normal base already is F or newer, so start-point mode does not apply.
3. `merge-base(HEAD, T) == merge-base(F, T)`, meaning the branch has not merged the integration branch since it started. If false → start-point mode is unavailable (S22 class).
4. Otherwise both modes are offered. The preview shows:
   - the files changed on both sides for each base (`git diff --name-only`; works with every supported Git);
   - how many files of F's own work the result will take from the integration branch, with the list on demand.

**Bridge commit.** `X = commit-tree(tree(T), parents: T, F)`. Its message is `spec(update): treat <integration> as containing <F12> (squash-merged)`, with trailers `Nevo-Operation`, `Nevo-Kind: branch-update-bridge`, `Nevo-Assumes-Integrated: <F>`.
X is created with plumbing, the same way as `work-snapshot` (`work-snapshot/git.ts:30,380`), and pinned in the plan. The Engine then merges X instead of T. Git's merge base of (HEAD, X) is F, so the merge is an ordinary `git merge` with an ordinary conflict state, and no custom-base plumbing or hand-written `MERGE_HEAD` is needed.
Afterwards T is an ancestor of the branch, so the next update and the PR diff are normal. X adds no foreign history: the branch already contains F's ancestry.
Why not a custom merge base: `git merge` has no base option. `merge-tree --merge-base` needs Git 2.40 and gives no checkout conflict state for the IDE. The Engine's floor is Git 2.31 (`agent-git-environment.ts`, `work-snapshot/git.ts:30`).

## 2. Contract

### 2.1 Integration branch resolution (same order as Close, `lifecycle/preflight.ts:702-806`)

1. A linked workspace with a pinned `integrationDestination` → its `branch`.
2. Otherwise `git.integrationTargetBranch` from the Project Home policy (`readProjectGitPolicy`).
3. Otherwise refuse `integration-target-missing` with candidates (S17).

The **local** ref `refs/heads/<branch>` is read and pinned as T. Nothing is fetched. The integration checkout need not be clean or on that branch, because it is not touched.

### 2.2 Preconditions, all explained before the action (preview = `GET`, rechecked at reservation)

| Check                                                                                                      | Refusal                                                           | Source reused                                                                |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Git on for the project                                                                                     | `BRANCH_UPDATE_GIT_OFF`                                           | repository-mode                                                              |
| Checkout registered, available, attached branch, not the integration branch                                | `BRANCH_UPDATE_PREFLIGHT` / `branch-detached`, S16                | `inspectRegisteredWorkspace`, Close blockers                                 |
| No merge, rebase, cherry-pick, revert or sequencer in progress; no `index.lock`                            | `BRANCH_UPDATE_PREFLIGHT` / `git-operation-in-progress`           | `requireNoGitOperation` (`preflight.ts:136`)                                 |
| Clean checkout: no staged, modified or untracked files, ignored files excepted                             | `BRANCH_UPDATE_PREFLIGHT` / `uncommitted-changes` with `attempts` | `inspectCleanGitWorkspace` (`preflight.ts:334-389`) with no accepted paths   |
| No unsettled execution claim on the checkout (Turn admitted, dispatched or `unknown`)                      | `RESOURCE_CONFLICT` with `SessionTurnBlocker`                     | `assertNoForeignExecutionClaim`, `agentTurnClaimMessage` (`resources.ts:90`) |
| No open agent attempt, held suspension, or pending/failed attempt commit or work snapshot for any occupant | `BRANCH_UPDATE_BLOCKED` with blockers                             | `readableAttemptCommitHolds`, checkout-git `attempts`                        |
| No unsettled Create, Close, document change, manual commit or update on `checkout:<ws>` / `ref:<branch>`   | `RESOURCE_CONFLICT`                                               | claim sources                                                                |
| Branch not protected for Engine commits                                                                    | `BRANCH_PROTECTED`                                                | `engineCommitRefusal`                                                        |
| Integration side does not touch an occupant's `specs/active/<slug>/`                                       | `BRANCH_UPDATE_SPEC_RECORDS_CHANGED`                              | new path check                                                               |
| HEAD and T equal the values the owner saw                                                                  | `BRANCH_UPDATE_STALE`                                             | —                                                                            |

### 2.3 Journal (`<stateRoot>/engine/operations/branch-update/<operationId>.json`, durable core like Close and manual commit)

Plan, pinned at `reserved`: `specId`, occupants, `workspaceId`, `root`, `instanceId`, `branch`, H (HEAD), integration `{branch, source: pinned|configured, commit T}`,
`base: git|start-point`, `bridge?: {commit X, startCommit F}`, `configRevision`, `registryRevision`.

| Stage               | Written                                                                                    | Git effect after it                 | Recovery on positive evidence                                                                                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reserved`          | Plan pinned under the control lock, claim taken                                            | none                                | No Git effect yet. Revalidate and continue, or settle `abandoned`                                                                                                                                                                                                     |
| `merge-initiated`   | before `git merge --no-ff --no-commit <T′>` (T′ = X or T)                                  | merge                               | HEAD = H, no `MERGE_HEAD`, clean → merge did not run: run it again or settle `abandoned`. `MERGE_HEAD` = T′ with unmerged entries → `conflicts`. `MERGE_HEAD` = T′, none unmerged → `merged-clean`. Anything else (partial checkout, lock left) → `recovery-required` |
| `merged-clean`      | index tree from `git write-tree` pinned                                                    | none                                | Continue to commit                                                                                                                                                                                                                                                    |
| `conflicts`         | C = unmerged paths with conflict kind; fingerprint of the non-C index entries; `resolver?` | none; the Engine waits for a person | Stable. Restart changes nothing                                                                                                                                                                                                                                       |
| `commit-initiated`  | staged tree, message and included paths pinned                                             | `git commit`                        | Commit found by `Nevo-Operation` on top of H with parents (H, T′) and the pinned tree → `completed`. HEAD = H, `MERGE_HEAD` = T′, index tree = pinned → commit again. Else `recovery-required`                                                                        |
| `abort-initiated`   | before `git merge --abort`                                                                 | abort                               | HEAD = H, no `MERGE_HEAD` → `aborted`. `MERGE_HEAD` still there → abort again. Else `recovery-required`                                                                                                                                                               |
| `completed`         | outcome `merged` / `concluded-outside` / `up-to-date`, commit sha                          | —                                   | —                                                                                                                                                                                                                                                                     |
| `aborted`           | outcome `aborted` / `aborted-outside`                                                      | —                                   | —                                                                                                                                                                                                                                                                     |
| `recovery-required` | facts and reason                                                                           | —                                   | Owner command `specs branch recover`. It only settles when the evidence above holds, or after the owner releases the operation once no Git operation is in progress (`release`: SpecFlow stops tracking it, no Git effect)                                            |

The Runtime resumes Engine-mutation stages at startup, as it does for Close. `conflicts` is not resumed; it waits for the owner.

**Claim resources.** In `reserved`, `merge-initiated`, `merged-clean`, `commit-initiated` and `abort-initiated` the journal holds `checkout:<ws>` and `ref:refs/heads/<branch>` exclusively.
In `conflicts` it holds the same resources with one exemption: a Session Turn claim (`external`) whose `ownerId` is the recorded resolver Session (3.3, isolation).

### 2.4 Continue: what is checked and what is staged

1. Journal in `conflicts`. No unsettled execution claim on the checkout (the resolver's Turn has ended and settled). No `index.lock`.
2. Git state: HEAD = H and `MERGE_HEAD` = T′. Otherwise reconcile as in S25.
3. For every path in C:
   - the working file has no line starting with `<<<<<<<` or `>>>>>>>` (text files; `=======` alone is not checked, because Markdown uses it);
   - binary and delete/modify conflicts need the file to exist as chosen, or to be absent as chosen.
4. Non-C paths:
   - the index entries equal the fingerprint pinned at `conflicts`, so nobody staged or unstaged anything else;
   - the working tree equals the index, with no untracked files.
     Any path that breaks this is refused (`BRANCH_UPDATE_CONTINUE_BLOCKED`, reason `outside-changes`, listed). The exception is a path the owner names explicitly in `include` (UI: "Also include these changes in the merge commit"; CLI `--include <path>`). Typical example: a file the agent changed to fix the build after the merge.
5. Stage exactly C ∪ include, with literal pathspecs (`git add --all --literal-pathspecs -- <paths>`, so deletions are staged too). Never `git add -A` on the checkout.
6. `git ls-files --unmerged` must be empty. Pin `git write-tree`, write `commit-initiated`, commit, and verify the parents and the tree.

Refusal reasons of `BRANCH_UPDATE_CONTINUE_BLOCKED`: `turn-running`, `markers-remaining` (paths), `outside-changes` (paths), `index-changed`, `unmerged-remaining`.
SpecFlow does not run project build or test commands at Continue. It cannot know them. The agent runs them (S4), or the owner does.

### 2.5 The merge commit

- Made by a new commit-port method `concludeMerge`. The existing `preflight` refuses `MERGE_HEAD` and unmerged paths (`git-adapter.ts:49-57,147-163`), and `commit` runs `git commit --only` (`port.ts:80-93`), which cannot conclude a merge.
- Same rules as every Engine commit: author is the owner's Git identity, committer is the Engine, hooks and signing off, protected-branch guard.
- The merge itself runs with the user's Git configuration (merge drivers, `autocrlf`) except hooks.
- Subject: `spec(update): merge <integration> into <branch>`.
- Body: `Brings <branch> up to date with <integration> at <T12>.` plus `Conflicts: N, resolved by the owner.` or `Conflicts: N, resolved with agent <provider · model> in Session "<title>", continued by the owner.`
- Trailers:
  - always: `Nevo-Action: branch-update`, `Nevo-Operation`, `Nevo-Kind: branch-update`, `Nevo-Spec` (occupants), `Nevo-Integration: <branch>`, `Nevo-Integration-Commit: <T>`, `Nevo-Base: git|start-point`;
  - when there were conflicts: `Nevo-Conflicts: <N>`;
  - when an agent resolved them: `Nevo-Resolver-Session: <sessionId>`, `Nevo-Model: <model id>`;
  - when paths were included: `Nevo-Included: <count>`.

**What stays unchanged.** Every earlier commit and its SHA. Attempt trailers (`Nevo-Attempt`, `Nevo-Step`). `findByOperation(sinceHead)`, which judges by ancestry, and ancestry is preserved: the first parent is the old HEAD.
Pinned workflow runs: definitions are read from Project Home (`workflow/composition.ts:81-87`), and a pinned run whose workflow file changed fails closed (`definition-changed`). Only S15 can change them.

**History.** The Activity section gets a `branch_updated` event from the commits with `Nevo-Action: branch-update` on the branch's first-parent history (bounded `git log`), so it outlives journal retention. In-progress and refused states come from the journal.
The agent-profile refusal text (`workflow/agent/context/gather.ts:153`) and ADR 0026 D13 ("SpecFlow has no action that updates a branch") are changed to point to Update branch.

### 2.6 API (Runtime, `spec.update-branch`, Q3) and CLI

| HTTP                                                                                                                  | CLI                                                       | Notes                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/specs/:specId/branch-update`                                                                                | `specs branch status <spec> [--json]`                     | Integration `{branch, commit, source}`, `head`, `ahead`, `behind`, `bothSides` count, optional `startPoint {commit, startedFrom?, bothSides, takesIntegrationVersion}`, blockers, the in-progress operation `{operationId, stage, conflicts[{path, kind}], resolver?, continueBlocked?}`, consequences (other occupants, `.nevo/` changes, affected stashes) |
| `POST …/branch-update` `{operationId, base: 'git'\|'start-point', expectedHead, expectedIntegrationCommit, confirm?}` | `specs branch update <spec> [--from-start-point] [--yes]` | → `completed`, `up-to-date` or `conflicts` (200), or refusal (409/503)                                                                                                                                                                                                                                                                                       |
| `POST …/branch-update/:operationId/resolver` `{sessionId}`                                                            | — (UI only; the Runtime sends the brief)                  | Records the resolver; refused while a Turn runs                                                                                                                                                                                                                                                                                                              |
| `POST …/branch-update/:operationId/continue` `{include?: string[]}`                                                   | `specs branch continue <spec> [--include <path>]…`        |                                                                                                                                                                                                                                                                                                                                                              |
| `POST …/branch-update/:operationId/abort` `{confirmDestructive?}`                                                     | `specs branch abort <spec> [--yes]`                       |                                                                                                                                                                                                                                                                                                                                                              |
| `POST …/branch-update/:operationId/recover` `{release?: true}`                                                        | `specs branch recover <spec> [--release]`                 |                                                                                                                                                                                                                                                                                                                                                              |

All `specs branch *` commands go into `REFUSED` in the CLI agent routing (`agent-broker/routing.ts:42-86`). The routing table test requires this.

## 3. Agent conflict resolution: can an agent physically do it today?

### 3.1 Findings

| Question                                                                 | Today                                                                                                                                                                                                                             | Evidence                                                                       |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Can the agent edit conflicted files in a mid-merge checkout?             | **Yes.** They are ordinary working-tree files. Write/Edit inside the worktree run without the owner.                                                                                                                              | ADR 0026:280-284                                                               |
| Does the mid-merge write refusal block Session or Turn admission?        | **No.** Turn admission checks the registry, the incarnation and the claims, not Git state.                                                                                                                                        | `execution/operations.ts:123-185`; `sessions/effects/engine.ts:253-290`        |
| What does the mid-merge state refuse?                                    | Every Engine commit (`git-busy`, `unmerged-paths`). Document writes with auto-commit on (the preflight runs). It does **not** refuse manual-mode or attempt writes (no preflight runs).                                           | `git-adapter.ts:49-57,147-163`; `documents/write/git-preflight.ts:36-38,63-93` |
| Can a Session run work that is not a step, Task or attempt?              | **Yes.** A write Turn of a Specification-associated Session without an attempt is a first-class case. `attemptId` is optional at admission.                                                                                       | ADR 0026:112-125 (D11b); `sessions/effects/engine.ts:263-268`                  |
| Who stages and commits?                                                  | Nobody, today. The commit port refuses mid-merge and cannot conclude a merge.                                                                                                                                                     | `port.ts:80-93`; `git-adapter.ts:147-163`                                      |
| Can the agent run build and tests?                                       | **Yes.** Shell commands other than the product CLI are decided by the Session's work mode (Auto may run them; other modes ask the owner).                                                                                         | ADR 0026:282-284, D20 (526ff)                                                  |
| Can the agent run `git add`, `git commit` or `git merge --abort` itself? | **Physically yes.** The broker governs only `nevo-specflow`. Raw Git runs under the work mode. The protocol is cooperative, not containment. The Runtime even shapes the agents' Git environment because agents run `git commit`. | ADR 0026:17, 836-842; `agent-git-environment.ts:1-15`                          |
| Can the agent reach the owner's update commands through SpecFlow?        | **No**, once they are listed in `REFUSED`. Any unlisted command is refused too (`AGENT_SCOPE_REFUSED`).                                                                                                                           | `agent-broker/routing.ts:42-86,168-180`                                        |
| Which broker capability does resolution need?                            | **None.** No SpecFlow write is needed. Reads (`docs`, `specs show`, `git diff`/`status`) are local.                                                                                                                               | `routing.ts:114-129`                                                           |

**Answer.** Yes. An agent can resolve conflicts with today's Session mechanism: an ordinary D11b Turn, no attempt, no new Session kind, no broker change.
"Resolve with agent" is not possible without these four small changes:

1. **An Engine operation that concludes the merge**: `concludeMerge` in the commit port (2.5). It is needed for local resolution too.
2. **The update journal as a claim source**, admitting only the resolver Session's Turns while in `conflicts` (isolation). This needs `ownerId` passed into the `external` claim check: `ClaimSelf` today carries only `operationId` (`durable/claims.ts:90-94`).
3. **The resolver record** on the journal: Session id, plus provider and model taken from the Session at Continue. Used for attribution.
4. **The resolution brief**: Engine data rendered by the Runtime and sent as the Turn's message with a new origin `specflow-branch-update-brief`. This follows the `specflow-step-brief` pattern so it is shown as SpecFlow's message, not the owner's.

A raw `git commit` or `git merge --abort` by the agent cannot be prevented, as in ADR 0026's trust model. It is made harmless: the brief forbids it, and the Engine reconciles it by evidence as `concluded-outside` or `aborted-outside` (S25). It is never mistaken for an Engine merge, because the commit has no `Nevo-Operation` trailer.

### 3.2 Owner points 1–7

| #   | Requirement                                      | How                                                                                                                                                                                                                                                                                                                                                                   |
| --- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Isolation                                        | In `conflicts` the journal holds `checkout:<ws>`. Turn claims, Engine writes, Create, Close, manual commit and other updates overlap it and are refused. The only exemption is a Turn claim whose `ownerId` is the recorded resolver Session. Starting an agent attempt is a workflow write and is refused. The checkout claim also lets only one Turn run at a time. |
| 2   | Continue tells resolved files from other changes | C is pinned from Git's unmerged index at `conflicts`. Only C plus explicit `include` paths are staged, with literal pathspecs. Any other working-tree, index or untracked change refuses `outside-changes` with its paths (2.4). No `git add -A`.                                                                                                                     |
| 3   | Recovery                                         | The journal is Engine state written before every Git effect (2.3). A Runtime restart, a provider crash or a usage limit only ends the Turn. Its claim settles through the existing native-stop recovery or Check outcome, and the journal stays in `conflicts`. Git's `MERGE_HEAD` is a second, independent fact.                                                     |
| 4   | Abort after the Session crashed                  | Abort needs only that no claim is admitted or dispatched. A crashed Turn's claim in `unknown` is settled first by the Session's existing reconcile (native-stop evidence, ADR 0027), which Abort triggers. If the evidence cannot be obtained, Abort is refused with the existing message, never forced. Abort needs no Session at all.                               |
| 5   | Preconditions                                    | Clean checkout and no Git operation in progress (2.2), checked in the preview and again at reservation.                                                                                                                                                                                                                                                               |
| 6   | Attribution                                      | The resolver Session id, provider and model go on the journal and into the trailers `Nevo-Resolver-Session` and `Nevo-Model`, plus a body line. This holds whoever authors the merge commit (the owner, by Engine rule).                                                                                                                                              |
| 7   | Agent permissions                                | It can edit files (Write/Edit in the worktree) and run build and tests (work mode). It cannot Continue or Abort through SpecFlow (`specs branch *` is in `REFUSED`, and the broker has no such operation). Raw Git is covered in 3.1.                                                                                                                                 |

### 3.3 Resolve with agent flow

1. Repository → [Resolve with agent] → choose a Session associated with the Specification (new or existing; provider and model picker as today). The Session must have no running Turn.
2. `POST …/resolver` records the Session. The Runtime sends the brief as that Session's next Turn.
3. The brief contains, as references and in fences as for step briefs:
   - the Specification (overview, decision documents);
   - the integration branch with T and its incoming commits (`git log H..T′` summary);
   - the Specification branch with H;
   - the base mode;
   - C with the conflict kind per path;
   - repository instructions (`sessions.agentInstructions` / `AGENTS.md`), including how to build and test.
4. The brief's rules:
   - edit only what is needed;
   - do not stage, commit, abort, reset, check out or stash;
   - run the project's checks;
   - end with a summary per file, listing every file changed outside C and why.
5. The Turn ends. Repository shows C as resolved or still marked, plus any outside changes. The owner reviews the diff (Changes) and presses Continue, or Abort.
6. More Turns in the same Session are allowed (follow-ups). A different Session needs a new resolver record, which replaces the old one.

## 4. Rebase analysis (not planned)

A rebase rewrites every commit of the Specification branch. History refers to those SHAs in places that a backup branch does not fix:

- **Attempt commits.** The step results and attempt records name the attempt by operation id. The attempt commit and its replay are found with `findByOperation(root, operationId, sinceHead)`, which requires `sinceHead` to be an ancestor of HEAD (`port.ts:94-100`, `git-adapter.ts:187-194`). After a rebase it returns `history-changed`, and recovery treats that as manual-recovery-required.
- **Snapshots.** `Nevo-Snapshot`, set-aside and discarded refs record base commit B for Restore tiers A and B (ADR 0037 §8). Rebased B no longer matches HEAD's ancestry, so restores are refused.
- **Create and Close evidence.** The Create commit (the start-point fact, 1.1) and Close's pinned heads become unreachable from the branch.
- **Ledger.** Ledger records pin a `head` (`uncommitted-write.ts:19-44`).
- **Collaboration.** A pushed branch needs a force push, which contradicts "no automatic push" in spirit and breaks open review threads.

To support it, every stored SHA would need a rewrite map (old → new), as `git rebase` writes in `rewritten-list`, applied atomically to journals, refs and snapshot manifests, with recovery for a partial rewrite. Commit trailers inside rewritten commits survive, but references to other SHAs inside messages (`Nevo-Snapshot`, `Nevo-Assumes-Integrated`) would point at stale objects.
Conclusion: Rebase is possible only as a "rewrite SpecFlow's references" operation. That is a separate design of significant size and risk. Merge stays the only strategy.

## 5. UX outline (input for a later mock)

Placement: the existing Repository view. The "Base branch", "Local conflicts" and "Integration status" facts already exist (`git/views/RepositoryView.tsx:18-53`) and become live. Messages are short, consequences are visible, and details open on demand.

| State               | Shown                                                                                                                                                                                                                                                                                         | Actions                                                                                               |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Up to date          | "Up to date with `main` (local)."                                                                                                                                                                                                                                                             | —                                                                                                     |
| Behind              | "`main` has 12 new commits. Branch update available." Ahead/behind counts. "3 files changed on both sides." Details: commit list; "Compared with your local `main`; SpecFlow does not fetch."                                                                                                 | [Update branch]                                                                                       |
| Behind, squash case | As Behind, plus: "This branch started from work `main` does not contain by history (`feat/x`, a1b2c3d). If that work was squash-merged into `main`, update from its start point." For each choice: files changed on both sides (553 vs 4); "Takes `main`'s version of 12 files of that work." | [Update branch] [Update from start point]                                                             |
| Blocked             | One line per blocker with its remedy: "2 uncommitted files: commit them first" [Open changes]; "An agent is working in this checkout"; "Agent attempt 'Implement' waits for its commit" [Open].                                                                                               | Update disabled with the reason shown beside it, not hidden                                           |
| Updating            | Progress "Merging `main`…" (one request)                                                                                                                                                                                                                                                      | —                                                                                                     |
| Conflicts           | "Update in progress: 4 merge conflicts." File list with conflict kind and state (marked / resolved). Resolver line when set: "Agent in Session 'Resolve conflicts' (Claude Code · Opus) is working" or "…finished; review the changes".                                                       | [Resolve with agent] [Resolve locally] (explains: edit in your IDE, then Continue) [Continue] [Abort] |
| Continue blocked    | Reason first: "2 files still contain conflict markers", "An agent is still working", "3 files changed outside the conflicts" with the list and per-file "include in the merge commit".                                                                                                        | [Continue] stays visible, disabled with the reason                                                    |
| Done                | "Updated with `main`. Push the branch to update its pull request." Activity: "Branch updated from `main` (4 conflicts, resolved with agent)".                                                                                                                                                 | —                                                                                                     |
| Failed / recovery   | "The update stopped and needs a check." Facts (HEAD, merge state) and what each recovery option does.                                                                                                                                                                                         | [Recover] [Abort] when allowed                                                                        |

## 6. Test plan (test budget: real Git only where Git is the subject)

Real-Git tests (one file, small fixtures, Linux or CI):

1. Clean update → merge commit with parents (H, T), trailers, first parent preserved.
2. Conflicting update → `conflicts`, C pinned. Resolve by file edit. Continue stages only C → commit.
3. Continue refusals in one table-driven test: markers left, an outside change, index changed, `include` accepted.
4. Abort after conflicts → HEAD = H, no `MERGE_HEAD`.
5. Start-point mode on a squash fixture: A branch, B started mid-A, `main` squash of A. Bridge plus merge gives a clean result, and the next update uses the normal base.
6. Reconciliation outside SpecFlow: `git commit` → `concluded-outside`; `git merge --abort` → `aborted-outside`.
7. Crash cuts at `merge-initiated` (before and after the merge), `commit-initiated` (before and after the commit) and `abort-initiated`, using the existing journal hook seams. Recovery reaches the documented stage.

Unit tests (no Git):

- the base-mode decision rule (1.1);
- claim-source overlap with the resolver exemption, including a non-resolver Turn refused in `conflicts`;
- the marker scanner (Markdown `=======` not flagged);
- the commit message and trailers;
- CLI routing table (`specs branch *` in `REFUSED`);
- endpoint schema and refusal mapping.

UI: Storybook stories for the Repository states, no e2e.

## 7. Slicing

One PR: Engine operation, journal, claim source, commit-port method, Runtime endpoints, Resolve with agent wiring, CLI, Repository UI, ADR, reference docs.
Reasons: the parts are not useful alone. An update without conflict handling leaves the checkout mid-merge with no way out in SpecFlow, and the UI without the operation shows nothing.
The mock comes first (owner acceptance of visual surfaces) and goes in the same PR. The start-point mode (1.1) is the one part that could be left out if the owner decides so (Q1), without changing the rest.
The ADR records: merge-only, the journal and claim rules, the D11b Turn for resolution, the bridge commit, and Rebase rejected.

## 8. Owner decisions (2026-12-16)

The answers to Q0–Q6 are: Q0 A with a correction, Q1 A with conditions, and Q2–Q5 A. Q6 is B, so remote status is a separate topic. These decisions override the earlier sections wherever they disagree. The next step is the UX mock; implementation starts only after the mock is accepted.

1. **Q0: a Turn bound to the operation.** It is still an ordinary Session, with no workflow and no attempt, but the resolver Turn carries `branchUpdateOperationId`. A `sessionId` alone never grants access to the checkout.
   - The claim admits a Turn only when its `branchUpdateOperationId` matches the open operation and its Session is the recorded resolver.
   - The provider and model are recorded when the Turn runs, on the operation's resolver record. They are never read from the Session's current configuration at Continue, because the model may change in the meantime.
2. **Q1: Update from start point is an advanced mode with explicit consent.**
   - **Two modes.** The standard update and the advanced "Update from start point" are separate modes. The advanced one is never preselected and never presented as a detected squash; SpecFlow does not detect squashes.
   - **Preview.** The preview shows what may be skipped: the files and changes of the start commit F whose integration-branch version will win.
   - **Consent.** The owner confirms the assumption explicitly ("I confirm F's work is already in `<integration>`").
   - **Partial-squash test.** A real-Git test covers an upstream that contains only part of F's work. The preview must make the skipped part visible, and the test documents what is lost if the owner confirms anyway.
3. **Continue: technical readiness vs a correct resolution.** No conflict markers and no unmerged index entries mean only that the merge _can_ be concluded, not that it was resolved correctly. This matters especially for binary files, delete/modify and renames.
   - The UI shows two separate things: the technical readiness that the Engine checks, and the owner's judgement of correctness, which the owner confirms on Continue.
   - Binary, delete/modify and rename conflicts are listed with their kind, so the owner can review them.
4. **Agent Git safety.** The broker does not block raw `git` run by an agent. Reconciliation detects an unauthorised state change; it does not prevent one, and the design must not describe that as harmless. The existing trust model is accepted for #264. Sandboxing is out of scope.

### 8.1 Owner decisions, round 2 (2026-12-16, after the mock)

1. **Abort while the agent works: option C, with an MVP fallback.**
   - While the agent works, the actions are **Stop agent** and **Stop agent & abort**.
   - "Stop agent & abort" is a composition of the existing Turn stop and this operation's Abort, not new session-interruption logic. In order:
     1. the owner confirms;
     2. the Runtime stops the Turn with the existing mechanism;
     3. the Engine gets positive evidence that the Turn ended and its claim was released;
     4. only then does it Abort.

     If the stop can't be confirmed, the merge stays open and recovery is offered.

   - While the agent is stopping, every repository-changing action is blocked.
   - Fallback: if this composition needs a substantial extra orchestration or recovery mechanism, the MVP is a separate Stop agent plus Abort disabled while the agent works. The PR scope must not grow for one button's convenience.
2. **RepositoryView gets redesigned within #264** (layout only, no functional extension; the backend stays as designed). Corrected after the first redesign: **a flat, compact panel of sections with headings and separators, not a collection of cards.**
   - Sections: Repository & checkout (repository, checkout, current and integration branch side by side); Branch status (ahead/behind with Update branch next to it, the comparison line, incoming commits, Advanced); Working tree (status, View changes); Pull requests.
   - Use the desktop width with related facts in columns; actions sit next to the data they act on; responsive down to 375.
   - Only an active operation, conflicts or recovery get a larger section, in the same flat style.

3. **Completeness, before implementation starts:**
   - a recovery-required state and view;
   - the Abort confirm, the stopping state and a cancelled result;
   - "no conflict markers" kept apart from "unmerged index entries" (the Engine stages on Continue, so no green result for a check that hasn't run);
   - the start-point dialog shares the standard warnings (stash Restore, Project Home, shared checkout) and shows the full skipped list with diffs;
   - the agent/Session choice flow and the Resolve locally flow;
   - a list of hundreds of conflicts that stays usable;
   - the branch changing after the preview;
   - Repository facts that always match the operation state.
4. **For implementation:**
   - The review confirmation is invalidated whenever files or the include set change.
   - Attribution lists every resolver Session when there were several, not just the last one.
   - The update appears through the existing activity/history mechanism; there is no separate history on the card.
   - Interaction tests cover state transitions, confirmations and blocking, not just visibility.

### 8.2 Owner decisions, round 3 (2026-12-16, mocks accepted)

The mock states are accepted (layout and concepts). The remaining corrections go into the implementation, with no new mock round:

1. **Recovery:** Abort is enabled only after Check again has confirmed a safe repository state. Until then it is disabled with its reason.
2. **Long dialogs on mobile** (start point, partial squash): the body scrolls and the actions stay visible.
3. **Safety copy reflects what the Engine verified.** There is no unconditional "Nothing is lost" or "every resolution is discarded". The copy covers untracked files left behind.
4. **Resolve with agent:** reuse the existing agent configuration (provider, model, effort via `AgentConfiguration`) and the existing Session choice (a new Session, or an existing Session of this Specification). No simplified picker.
5. **Full file path on touch devices:** not only in a tooltip.

**Branch commit history (accepted):**

- A right-hand column, "Commits on this branch (N)", for `integration..HEAD`. It is read-only and shows 50 entries, then Show more.
- It reuses the `Timeline` from `@nevo/ui`, grouped by day like Activity history.
- Each entry shows the Git author separately from the agent/model and Task recorded for it; the two are never merged.
- Merge commits are visible; an update merge is titled "Update from main".
- The copy states Git facts only ("Not in main's history"). It never suggests the work still waits for integration, because after an upstream squash, earlier commits may already be in main by content.
- There are no cards and no separate operation history. Completed no longer has an "In history" block.
- Layout: two columns from 928 px of content width (sections panel 560–760 px, gap 48 px, history 320 px), via an optional `minWidth` on `useMainSecondaryLayout`. Below that, the history is a collapsed section after Pull requests.
- New read model: a bounded commit list for a range, shared with "View incoming commits".

**History, final owner notes (layout frozen; no further mock iterations):**

- PL copy: "Agent: Claude Code · Opus 4.7" (not "wykonał"); the heading line "Commity spoza historii main". The EN "Not in main's history" stays.
- The Task in a history entry is a link to the Task when the association exists.
- A merge commit whose conflicts were resolved by agents shows their attribution in the timeline: each resolver Session with its provider and model, from the merge commit's trailers.
