---
id: adr.0044-git-remote
type: adr
title: "The Engine fetches, pushes and pulls through one remote port, and compares with the remote's integration branch"
status: current
date: 2026-12-26
scope: specflow
areas: [workflow, runtime, cli, ui]
tags: [git, remote, fetch, push, pull, credentials, integration-branch, base-ref]
summary: >
  Git over the network runs through one Engine port with its own process runner: no prompt, no
  stored credential, a timeout that ends the whole process tree, never under the control lock. Fetch
  moves only refs/remotes/<remote>/*. Branch update, the branch's history and the default base of
  Create use the remote's integration branch when it exists. A Specification branch is pushed to the
  same name, never with force, and pulled only by fast-forward; a diverged branch is merged by the
  branch update. No journal is kept for the network: the refs and the remote are the record.
related:
  - adr.0013-engine-owned-commits-and-protected-branches
  - adr.0018-engine-commit-policy-and-manual-commit
  - adr.0038-specification-branch-update
  - adr.0039-branch-commits-readable-with-repository-view
  - adr.0048-what-the-git-host-merges
  - adr.0051-repository-of-the-project
  - architecture.runtime.authorization
  - reference.cli.specflow-specification-commands
---

# 0044 — The Engine fetches, pushes and pulls through one remote port, and compares with the remote's integration branch

## Status

Current. The direction was accepted by the owner for issue #465 (2026-12-26). It is implemented in
steps: decisions 1 to 5 first, then the comparison with the remote, push and pull, and the merge of a
diverged branch.

It **extends** ADR 0018, which left push out of scope and named its conditions, and **amends**
ADR 0038: the integration branch of an update is the remote's when there is one, and an update can
merge the branch's own remote counterpart. It is **amended by**
[ADR 0048](0048-what-the-git-host-merges.md): the commits of a merged pull request are not `outgoing`,
and by [ADR 0050](0050-close-through-a-pull-request.md): where Close merges, and how the local
integration branch follows the remote after it. It is **extended by**
[ADR 0051](0051-repository-of-the-project.md): all branches of the project are read, and one that belongs
to no Specification is pushed, pulled and updated by its name.

## Context

SpecFlow used no network. A new Specification started from the local integration branch or from
whatever the Project Home had checked out, and Update branch merged the local integration branch. In a
project where pull requests are merged on a Git host, that local branch falls behind, or holds commits
that were squashed on the remote: #465 is a Specification that started from a feature branch that had
already been merged. The owner fetched, pulled and pushed by hand, outside SpecFlow, and no screen
showed whether a branch was published.

A network operation differs from every other Git command of the Engine. It can take a minute, it needs
credentials the Engine does not have, and its result is on another machine.

## Decision

1. **One port, one runner.** `VersionControl.remote` is the only way the Engine runs Git over the
   network. Its runner has no terminal and no stdin, switches off every prompt (`GIT_TERMINAL_PROMPT`,
   `GIT_ASKPASS`, `GCM_INTERACTIVE`, `SSH_ASKPASS_REQUIRE`), and ends Git with everything it started
   at the timeout. The user's credential helpers, SSH agent and `core.sshCommand` keep working.
   SpecFlow stores no credential and asks for none: an expired login is the failure `auth`, and the
   user signs in with Git.
2. **Which remote.** `branch.<integration branch>.remote` when it names a configured remote, else
   `origin`, else the only remote, else none. Git already holds this choice, so there is no
   configuration key. Without a remote everything works as before. The remote is shown by its name and
   host, never by its URL, which may hold credentials.
3. **Fetch** moves only `refs/remotes/<remote>/*`: the refspec is given on the command line and the
   configured one is switched off. It prunes branches the remote no longer has, and changes no local
   branch, tag or file. Fetches of one process are shared, and a caller may accept a recent attempt
   instead of a new one.
4. **No network under the control lock.** Others wait at most 5 seconds for the lock; a fetch or a push
   can take minutes. An operation reads its facts under the lock, releases it, and uses the network on a
   pinned commit.
5. **State.** `remote-state.json` in the project's local state holds what Git does not know: when a
   fetch was last tried and last succeeded, and why it failed. Ahead, behind and commits are read from
   the refs every time. Three counts of own commits exist: `ahead`, against the branch of the same name on
   the remote, says how far a diverged branch is; `outgoing`, against every branch of the remote, says
   what a push sends; `missing`, against the branch of the same name and the integration branch of the
   remote, says what an open pull request leaves out. A failed fetch blocks no read, Create, branch update or Close.
   The state lists the newest 20 commits of each side as a preview, and its counts cover all of them.
   The commit list of the branch (`range=outgoing` and `range=origin`) reads the rest by the same
   rule, in pages, and searches the whole range. A page belongs to one state of the range: when HEAD,
   the remote's branch or the number of commits changed, the next page is refused as stale.
6. **The integration branch is the remote's** (`refs/remotes/<remote>/<branch>`) for the branch
   update, the branch's history and comparison, when it exists; otherwise the local one. A
   Specification pinned to another branch than the project's uses the local branch. An unset
   `git.worktrees.baseRef` means the same branch instead of the Project Home's `HEAD`; an explicit
   value, `HEAD` included, is used as it is. Close merges into the local branch only where the project
   integrates locally ([ADR 0050](0050-close-through-a-pull-request.md)).
7. **Push** sends one pinned commit to the branch of the same name. The port has no force option and
   no `+` refspec. The first push of a branch needs a confirmation. A branch the remote has moved is
   refused with its state, and so is a push that `pushurl`, a second `url` or `pushInsteadOf` would send
   to another repository than the one fetched (host and path decide). The integration branch, a
   protected branch and a busy checkout are refused, and so is every push while the project names no
   integration branch.
   The user's `pre-push` hook runs, unlike the hooks of Engine commits, because Git LFS uploads its
   files there.
   A branch that belongs to no Specification is pushed, and pulled as in decision 8, by its name with the
   same rules (extended 2026-12-31). The rights are then needed at the project
   ([ADR 0051](0051-repository-of-the-project.md)).
8. **Pull** is a fast-forward or nothing, for the Specification's branch and for the local integration
   branch. A **diverged** branch is merged by the branch update with the remote's branch as its
   source: the same preview, conflicts, Continue, Abort and recovery.
   A pull never overwrites a file of the checkout that Git does not show as a change, such as an
   ignored one: it moves nothing and names the files.
   The pull of the integration branch is the project's operation and moves only
   `git.integrationTargetBranch`. For a Specification pinned to another branch the state shows how that
   local branch stands and offers no pull: the branch may belong to another Specification, and a right
   on the project does not reach it.
   A Close through a pull request also brings a local integration branch with commits of its own up to
   date, when each of them is proved to be on the remote (ADR 0050, decision 9). Pull does not.
   A push or a pull names the branch and the commit the user saw, and a pull of the integration branch
   names that branch. Both are checked under the control lock, and another one now is refused as stale.
   The commit alone is not enough, because two branches can be at the same one.
   **Commits that only the local integration branch has** are moved to a new branch on request, in the
   main folder, in any other worktree or without one. The new branch is made first, at the commit of the
   integration branch; the integration branch then goes to the remote's commit in the same way as in
   ADR 0050, and what it was on stays under `refs/nevo/main-before/<commit>`. `commits-move.json` in the
   local state names a move that has not ended; it is finished at the next start or by the same request.
   The integration branch moves only while the new branch has its commits: a new branch that is gone is
   made again first. Commits with files of an active Specification stay when it is worked on in the
   checkout that has the integration branch, because its files would go back or leave. One with a
   worktree of its own is no obstacle. One that the commits archive is active again in that checkout
   until the new branch is merged and pulled; when the remote's commit has it neither as active nor as
   archived, the commits stay, because SpecFlow does not work without its files. The main folder also
   needs a configuration at the remote's commit with Git on and the same integration branch. On Windows a file that another program holds open can stay
   in the checkout as an untracked one. The new branch is not pushed. What to do in Git when SpecFlow
   refuses the move is in [ADR 0051](0051-repository-of-the-project.md), decision 23.
9. **No journal for the network.** A remote ref changes atomically and the remote is the truth. After
   a crash or a timeout the next fetch shows whether a push arrived, and repeating it is harmless.
10. **Access.** Reading the state needs `spec.view`, its commit lists also `repository.view`. Fetch
    needs `repository.fetch` at the project scope. Push has its own capability on every Specification
    of the checkout, because publishing cannot be undone. An agent runs none of it: the broker refuses
    every `specs branch` command.

## Consequences

- A Specification starts from and is updated with what the team merged, not with the state of one
  clone.
- Commits that are only on the local integration branch no longer reach a Specification through Update
  branch. The state shows how many there are.
- The state is as old as the last fetch, and says so.
- A pull writes the checkout under the control lock, and other operations wait at most 5 seconds for
  it. With Git LFS the files are downloaded during that time, so a large pull can refuse them with
  `CONTROL_LOCK_BUSY`. Nothing is lost; they can be repeated.
- Not decided here: a Git host's API, pull requests, checks, pushing the integration branch, tags,
  submodules, several remotes per project.

## Rejected

- **Prompting for credentials, or keeping a token.** It would make SpecFlow a store of secrets for
  something Git's helpers already do.
- **`git pull`.** It decides between merge and rebase by configuration, and merges outside the branch
  update's preview and recovery.
- **Rebase or force push for a diverged branch.** Both rewrite commits that SpecFlow's records name
  (ADR 0038).
- **A configuration key for the remote.** It would repeat what Git's branch configuration says.
