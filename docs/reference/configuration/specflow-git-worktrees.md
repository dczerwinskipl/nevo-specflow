---
id: reference.configuration.specflow-git-worktrees
type: reference
title: SpecFlow Git/worktree policy reference
status: current
scope: specflow
areas: [configuration, cli]
read_when:
  - editing committed git policy
  - implementing branch and integration destination choices
summary: >
  Exact implemented E2 Git configuration defaults and their Create versus Close meanings, with the
  choice between a local merge and a pull request.
related:
  - adr.0018-engine-commit-policy-and-manual-commit
  - architecture.runtime.specflow-project-home
  - architecture.runtime.specflow-lifecycle
  - architecture.runtime.specification-close-through-pull-request
  - reference.configuration.git-hosting
---

# SpecFlow Git/worktree policy reference

## Committed Project Home policy

```yaml
git:
  enabled: true
  integrationTargetBranch: develop
  integration: pull-request # optional; unset: a pull request if the project has a remote
  worktrees:
    baseRef: develop # optional; unset starts from develop on the remote
    branchPattern: feature/{slug}
  commits:
    protectedBranches: [main, 'release/**']
    allowedBranches: ['feature/**', develop]
    auto:
      documents: true
```

| Field                           | Effect                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `git.enabled`                   | Required boolean if `git` exists; `false` or an absent `git` disables managed new-worktree creation, and a Specification Close then only archives in place (no commit, no integration, no repository precondition)                                                                                                                                                       |
| `git.worktrees.baseRef`         | Where a new worktree starts. Unset: `integrationTargetBranch` on the Git remote, fetched before the Create (offline: as of the last fetch); without a remote or without that branch on it, `HEAD` at **Project Home**. Set: `HEAD`, a local branch, a full commit ID, a tag (`refs/tags/…`) or a branch of the project's remote (`refs/remotes/origin/…`), used as it is |
| `git.worktrees.branchPattern`   | Default `feature/{key}-{slug}`; supports `{slug}`, `{key}` (the Specification key, `nevo-12`) and `{shortId}` (each at most once, at least one required)                                                                                                                                                                                                                 |
| `git.worktrees.buildOutput`     | Names of ignored files and folders that Close deletes with a worktree without asking; `*` and `?` match within one name. Replaces the default: `bin`, `obj`, `node_modules`, `dist`, `coverage`, `.turbo`, `.next`, `.vs`, `TestResults`, `*.tsbuildinfo`. At most 50                                                                                                    |
| `git.integrationTargetBranch`   | Optional short name of the branch a Close brings the work into by default, with `git.enabled: true`. The main folder must have it checked out: for a local Close at its start, for one through a pull request after the merge                                                                                                                                            |
| `git.integration`               | Optional `pull-request` or `local`: how Close brings a finished Specification into the integration branch. See [Integration](#integration)                                                                                                                                                                                                                               |
| `git.commits.protectedBranches` | Optional list of branch patterns on which the Engine never commits (default: none). See [Engine commits and protected branches](#engine-commits-and-protected-branches)                                                                                                                                                                                                  |
| `git.commits.allowedBranches`   | Optional allow-list of branch patterns; when non-empty the Engine commits only on matching branches (default: none = any branch)                                                                                                                                                                                                                                         |
| `git.commits.auto.documents`    | Optional boolean (default `false`). `true`: the Engine commits document edits by itself; otherwise they are saved and recorded as uncommitted until a manual commit. See [Auto-commit per capability](#auto-commit-per-capability)                                                                                                                                       |

`nevo-specflow init` asks for the pattern right after the integration target: presets
`feature/{key}-{slug}` (default, recommended: the Specification key is part of the branch), `feature/{slug}-{shortId}`, `spec/{slug}-{shortId}` or a
custom text validated by the Engine's own pattern validator. `{shortId}` is optional; without it
a taken branch is a normal conflict (`BRANCH_ALREADY_EXISTS` at planning, `CREATE_CONFLICT` for
overlapping reservations) and an existing branch is never overwritten. The effective pattern is
returned as `branchPattern` by create-options. The key of a new Specification is allocated only at the
reservation, so a client preview cannot know its number before the Create runs.

The workstation-local config cannot override committed `git` policy, with three exceptions: the
machine-specific worktree folder, `git.commits.auto` (see below) and `git.hosting`, where pull
requests are read from ([Git host configuration](git-hosting.md)).

## Integration

`git.integration` is a rule of the team: the workstation-local config refuses it.

| Setting        | Git remote | Close                                                    |
| -------------- | ---------- | -------------------------------------------------------- |
| unset          | none       | local                                                    |
| unset          | any        | through a pull request                                   |
| `pull-request` | none       | refused: no remote SpecFlow can use                      |
| `pull-request` | any        | through a pull request                                   |
| `local`        | any, none  | merges into the local integration branch, pushes nothing |

[Close through a pull request](../../architecture/runtime/specification-close-through-pull-request.md)
needs the branch merged on the remote first, then opens one for the archive. A Close keeps the way it
started with when the setting changes. Worktree and Workspace Close never merge locally in such a project.

Only a worktree that goes into `git.integrationTargetBranch` can use a pull request. A Specification in
the main folder, or in a worktree pinned to another branch, is always closed locally.

The remote is the one the integration branch tracks, else `origin`, else the only one. With several
remotes and none of these SpecFlow has no remote to use, as in a project without one. A remote without
a supported Git host counts: the pull requests are then opened and merged by hand.

## Engine commits and protected branches

When `git.enabled` is `true` the Engine commits the scaffold of a new Specification (see
[lifecycle](../../architecture/runtime/specification-lifecycle.md)). `git.commits.protectedBranches`
and `git.commits.allowedBranches` decide on which branches it may do so. They are committed Project
Home configuration only: the workstation-local config cannot set them (it may set only
`git.commits.auto`, see [Auto-commit per capability](#auto-commit-per-capability)), and a linked
checkout's own copy of the config is never consulted.

- **Nothing is protected by default.** `integrationTargetBranch` is not implicitly protected.
- A branch is refused when it matches any `protectedBranches` pattern (`branch-protected`), or when
  `allowedBranches` is non-empty and it matches none (`branch-not-allowed`). Protected always wins.
- A new worktree's generated or typed branch name is evaluated the same way and refused with
  `BRANCH_PROTECTED`; it is never renamed silently. The base ref and the integration destination are
  not evaluated, and Close/integration is not changed by this setting.
- With `git.enabled: false` (or no `git` block) the block is syntax-validated but inert: no commit,
  no check, no `commits` field in create-options.

Pattern grammar (close to GitHub's branch-protection patterns, matched case-sensitively against the
short local branch name, never `refs/heads/...`):

| Syntax                   | Matches                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------ |
| `*`                      | any run of characters except `/` (`release/*` matches `release/1.0`, not `release/1.0/rc`) |
| `**`                     | any run of characters including `/` (`release/**` matches `release/1.0/rc`)                |
| `?`                      | exactly one character except `/`                                                           |
| `[a-z]` `[abc]` `[!0-9]` | one character of the set (`!` or `^` negates; never `/`)                                   |
| anything else            | itself                                                                                     |

Validation is fail-closed with `GIT_POLICY_INVALID`: at most 50 entries per list, each 1-200 characters
of `A-Za-z0-9._/-` plus the pattern characters, no leading/trailing `/`, no `//`, no `..`, no
`refs/` prefix, no `.lock` suffix, balanced non-empty sets, no duplicates, and no pattern in both
lists. A wildcard-free entry must be a valid branch name. The UI can reuse the exact rule from
`@nevo/specflow-contracts/specs` (`matchesBranchPattern`, `branchPatternProblem`).

`nevo-specflow init` asks for the protected branches only when Git is enabled, as the last Git
question (after the integration target, the branch pattern and the worktree folder). It first asks
about each of `main` and `master` that **exists locally** (kept by default), then lets the owner add
any number of custom patterns in the grammar above; each pattern is checked by the Engine's own
validator before it is accepted (an invalid or duplicate one is explained and asked again). The
result is written to the **project** config as `git.commits.protectedBranches` only when it is not
empty (nothing selected writes no `commits` block) and is listed in the final review as
_Protected branches_. Protecting the integration target branch is allowed and does not break init;
the review explains that Nevo then cannot commit specifications directly on it, so they are created
in a new or an existing worktree, and that merging worktrees into it is not affected.

## Auto-commit per capability

`git.commits.auto` is an object of booleans, one key per Engine capability; the key set starts with `documents` (tasks,
reviews, definitions join it when they gain a manual commit). **Default `false` for every capability**: the Engine
commits nothing by itself unless the configuration enables it; a manual commit over the uncommitted changes is always
available. There is no per-request or CLI option. `nevo-specflow init` asks "Commit documents automatically?" (default: no) when Git is enabled; only a yes is written, to the workstation-local config (`git.commits.auto.documents: true`), and no answer writes nothing.

```yaml
# .nevo/config.yaml (committed) or .nevo/local/config.yaml (this machine)
git:
  commits:
    auto:
      documents: true
```

| Rule                           | Effect                                                                                                                                                                                                                                             |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Precedence                     | Local value, else committed value, else `false`. The effective value and its source (`project`, `local`, `default`) are readable (`GET /api/specs/:specId/uncommitted`)                                                                            |
| Local `git.commits`            | May contain **only** `auto`; `protectedBranches` and `allowedBranches` stay committed-only, so a local file never loosens protection                                                                                                               |
| Validation                     | A value that is not an object of booleans, or an unknown capability key, is `GIT_POLICY_INVALID` (committed and local file), also while `git.enabled` is `false`                                                                                   |
| Git disabled                   | The setting is inert: nothing is committed either way                                                                                                                                                                                              |
| Never governed                 | The Create scaffold commit and the commits of `init` and `definitions install` always happen                                                                                                                                                       |
| With `documents` off (default) | A save completes at once as `uncommitted` (no queue, no commit preflight, so a protected branch or a detached HEAD do not prevent editing); the paths are recorded in the uncommitted-changes ledger and Close is refused until they are committed |
| Changing the value             | Read fresh at each admission; the mode of a queued operation is pinned. turning it off: queued work drains normally. Turning it on: nothing is committed silently                                                                                  |

See [ADR 0018](../../architecture/decisions/0018-engine-commit-policy-and-manual-commit.md).

## Local worktree folder

```yaml
# .nevo/local/config.yaml (per machine, never committed)
git:
  worktreesRoot: ../my-trees
```

| Field               | Effect                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `git.worktreesRoot` | Folder receiving managed worktrees (`<root>/<slug>`). Default `<repo>-worktrees` next to the repository. Relative values resolve against the repository, absolute ones are used as is |

The folder must be outside the repository working tree and the `.git` directory; Create fails
closed otherwise. `nevo-specflow init` asks for it (default shown) and stores it only when it
differs from the default. Create journals store the absolute target path, so changing the folder
never affects a worktree reserved or created under a previous folder: recovery and idempotent
retries still use the originally reserved path (its folder name must equal the reserved slug and it
must stay outside the repository). Create-options return the effective folder as `worktreesRoot`
(`{path, exists}`) for a read-only "Worktree folder" line in the UI.

Create validates explicitly selected `integrationTargetWorkspaceId` as a **request field**, not a
configuration field. When selected, it pins the destination checkout ID, incarnation and branch
in the newly created workspace's local registration. When omitted, Close uses project policy.
Create does not validate eventual integration success, and changing `baseRef` alone does not
change the merge destination.

Generated worktree branch and path are reserved by Engine, not predicted by UI. Ref/branch
collisions, detached or dirty targets and unexpected membership are revalidated at mutation time.
See [HTTP API](../api/specflow-specification-operations.md).
