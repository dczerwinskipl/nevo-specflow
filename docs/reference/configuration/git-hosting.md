---
id: reference.configuration.git-hosting
type: reference
title: Git host configuration
status: current
scope: specflow
areas: [configuration, runtime, security]
tags: [git, github, gitlab, pull-request, credentials]
read_when:
  - connecting SpecFlow to GitHub, or to a GitHub server of a company
  - pull requests or CI do not appear for a Specification
  - using a token from an environment variable instead of the GitHub CLI
summary: >
  How SpecFlow finds the Git host it reads pull requests and checks from, how to sign in with the
  GitHub CLI or an environment variable, and the keys of git.hosting in the project and the local file.
related:
  - adr.0046-pull-requests-of-the-git-host
  - adr.0050-close-through-a-pull-request
  - reference.api.change-requests
  - reference.configuration.specflow-git-worktrees
  - architecture.runtime.configuration
---

# Git host configuration

SpecFlow reads the pull requests of a Specification's branch and their checks from the project's Git
host. When a user asks for it, it also creates a pull request, marks a draft as ready for review or
merges one ([ADR 0048](../../architecture/decisions/0048-what-the-git-host-merges.md)). A Close creates
the pull request of the archive, merges it by itself once CI has passed and the rules of the repository
are met, and closes it when it is cancelled. It also closes a pull request of the branch that is still
open although all of its work is merged
([ADR 0050](../../architecture/decisions/0050-close-through-a-pull-request.md)). A project on
GitHub.com needs no configuration, only a sign-in on the computer that runs SpecFlow:

```bash
gh auth login --hostname github.com
```

SpecFlow asks the [GitHub CLI](https://cli.github.com) for the token of this login when it needs one and
does not store it. A new login counts at once.

## Which host

The host is the one of the project's Git remote.

| Host                                   | Result                                                       |
| -------------------------------------- | ------------------------------------------------------------ |
| `github.com`, `<company>.ghe.com`      | GitHub                                                       |
| `gitlab.com`                           | Recognised, not supported yet; SpecFlow sends nothing        |
| Any other                              | Unknown until `git.hosting.provider` is set; nothing is sent |
| No remote, a local path, or Git is off | No pull requests                                             |

On a host without a supported API, or with `provider: none`, a Close through a pull request pushes the
branch of the archive and waits until somebody merges it there. A missing sign-in does not change the
process: the Close waits for the sign-in.

## Settings

```yaml
# .nevo/config.yaml: a GitHub server of the company
git:
  enabled: true
  hosting:
    provider: github
    host: git.example.com
```

```yaml
# .nevo/local/config.yaml: a token of this computer
git:
  hosting:
    tokenEnv:
      git.example.com: COMPANY_GITHUB_TOKEN
```

| Key                    | File       | Effect                                                                                                                                                                          |
| ---------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `git.hosting.provider` | Both       | `github`, `gitlab` or `none`. Needed for an own server. `none` switches pull requests off                                                                                       |
| `git.hosting.host`     | Both       | The web address of the server without `https://`, with a port if it has one. Needed only when the remote uses another name, for example a host for SSH                          |
| `git.hosting.tokenEnv` | Local only | For each host, the name of the environment variable that holds its token: capital letters, digits and `_`. The value is in the environment of SpecFlow or in `.nevo/local/.env` |

The local file overrides the project file key by key. The keys are read on every request, without a
restart. An invalid value refuses the `git` section with `GIT_POLICY_INVALID`, and the message never
repeats the value.

## Token from a variable

With `tokenEnv` for a host, SpecFlow uses this variable for exactly this host and does not ask the
GitHub CLI. It looks in its own environment and then in `.nevo/local/.env`
([keys of outside services](../../architecture/runtime/configuration.md#keys-of-outside-services)):

```dotenv
# .nevo/local/.env (ignored by Git)
COMPANY_GITHUB_TOKEN=...
```

A value in that file reaches no other program that SpecFlow starts. A variable that is not set is a
missing sign-in: SpecFlow does not use the login of the CLI in its place. `GH_TOKEN` and `GITHUB_TOKEN` are not used unless `tokenEnv` names them.

SpecFlow withholds a variable named here from the Git commands it runs, so that no hook of the repository
gets it. If a credential helper of Git reads the same variable for fetch and push, give SpecFlow another one.

The token needs read access to the repository: pull requests, checks, commit statuses and contents.
When it may read pull requests and not checks, SpecFlow shows them without a result of CI, and a Close
does not merge its archive. Creating, merging and closing a pull request from SpecFlow need write access
to pull requests and contents.

Everybody who may read the repository in SpecFlow (`repository.view`) sees what this account may read,
see [Authorization configuration](authorization.md).

## When nothing is shown

Settings, Git shows the provider, the host and whether there is a sign-in. A read that fails keeps the
last answer with its time; the reasons are listed in
[Pull requests HTTP API](../api/change-requests.md#a-host-that-cannot-be-read).
