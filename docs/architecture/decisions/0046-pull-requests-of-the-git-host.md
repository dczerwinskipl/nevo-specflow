---
id: adr.0046-pull-requests-of-the-git-host
type: adr
title: 'The Runtime reads pull requests and checks through one provider port, with the credentials the user already has'
status: current
date: 2026-12-27
scope: specflow
areas: [runtime, configuration, security, ui]
tags: [git, github, gitlab, pull-request, merge-request, ci, checks, credentials]
summary: >
  Pull requests and their checks are read from the project's Git host by the Runtime, through a port
  with one provider for each host product. The provider is recognised from the remote or named in
  git.hosting; an unknown host is never asked. The token is the login of the provider's own program,
  or an environment variable configured for exactly one host; SpecFlow stores none. Reads only: a
  failure is part of the answer, and without a host SpecFlow works as before. GitHub is implemented,
  GitLab is recognised.
related:
  - adr.0039-branch-commits-readable-with-repository-view
  - adr.0044-git-remote
  - adr.0048-what-the-git-host-merges
  - adr.0051-repository-of-the-project
  - architecture.runtime.authorization
  - reference.api.change-requests
  - reference.configuration.git-hosting
---

# 0046 — The Runtime reads pull requests and checks through one provider port, with the credentials the user already has

## Status

Current. The owner accepted the direction and the screens on 2026-12-26. GitHub is implemented. GitLab
is recognised and answered with "not supported yet".

It **extends** [ADR 0044](0044-git-remote.md), which left the API of a Git host, pull requests and
checks undecided. It is **extended by** [ADR 0048](0048-what-the-git-host-merges.md): whether a merge
is possible, creating and merging, and Update branch after a merge on the host, which changes
decision 10. It is **amended by** [ADR 0050](0050-close-through-a-pull-request.md): Close decides by
pull requests and CI. It is **extended by** [ADR 0051](0051-repository-of-the-project.md): the open pull
requests of the whole project, and which of its branches were merged.

## Context

After a push the work goes on outside SpecFlow: the user opens a pull request, waits for CI and merges
on the Git host. SpecFlow knew the branch and nothing of this, so the user looked in two places.

A Git host is different from a Git remote. It needs a token for an API, every request counts against a
limit, its texts are written by other people, and its product (GitHub, GitLab) decides the words and
the shapes.

## Decision

1. **The Runtime owns it, the Engine sends nothing.** The Engine reads from Git and the files which
   repository the remote names, which branch a Specification has and what `git.hosting` says. The
   Runtime chooses the provider and sends the requests. The commands that work without a Runtime stay
   without this network use.
2. **One port for all providers.** A provider names itself, recognises its public hosts, lists the
   change requests of branches and reads one of them with its checks. For the whole project it lists the
   open ones with CI of the integration branch, and the merged ones of many branches at once (extended
   2026-12-31). The code and the API say "change
   request"; the interface says pull request or merge request, by the provider's `term`. The path of a
   repository is one text, because GitLab has groups at any depth.
3. **Which provider.** `git.hosting.provider` when it is set, else the provider whose public host the
   remote names (`github.com`, a `*.ghe.com` tenant, `gitlab.com`). Any other host is unknown, and an
   unknown host gets no request, not even one that asks what it is.
4. **SpecFlow has no token of its own.** It uses the login of the provider's program (`gh auth token`
   for the host). `git.hosting.tokenEnv` names an environment variable for a host instead, only in the
   local file, because the variables of a computer are not a fact of the project. Its value may stand in
   `.nevo/local/.env`, like the keys of outside services. A configured variable
   without a value is a missing sign-in and does not fall back to the program: the user chose a token
   with other rights.
5. **A token belongs to one host.** The variable is found by the exact host. The program runs without
   its token variables (`GH_TOKEN` and the like), which it would answer with for any host. A redirect is
   a failure and is not followed. So a committed `git.hosting.host` cannot send a token to a host the
   user has no login for.
6. **A token leaves the Runtime only in the request to its host.** It is read for every request and
   kept nowhere. A failure is a kind (`auth`, `forbidden`, `unreachable` and so on), never a text of the
   host or of an exception, because either can repeat it. Agents do not get the variables: their
   environment is a list of its own. Git does not get the ones named in `tokenEnv` either, because a
   push runs the hook of the repository.
7. **Texts of the host are not trusted.** Titles, names and messages lose control characters and
   characters that turn the reading direction, and have a bounded length. The link of a pull request is
   made from the configured host and the number. The link of a check may lead to another service, and
   is given only when it is `https`.
8. **The result of CI is worked out here.** It counts the required checks, or all of them when the
   repository requires none. A required check that has not reported is shown as expected. GitHub's own
   summary stays pending for an optional status that never ends, and does not know a check that is
   missing. Required checks come from rulesets, from classic protection and from what someone without
   administrator rights can read of it. A run for a push and one for the pull request are two checks,
   and both count. A job that `needs` another is reported only when that one has ended, so without
   required checks the result is "running" until the check suites of the reported runs have ended. With
   required checks these suites do not change what a person may merge. Only the closing of a
   Specification waits for them, so an optional suite that never ends keeps it waiting; a suite in the
   status `WAITING` does not count. When the checks or the rules cannot be read whole, the result is
   absent, never "passed".
9. **Reads are shared and short-lived.** Nothing tells SpecFlow that something changed on the host, so
   an answer is given again for 15 seconds (a minute for the list of Specifications
   and for the reads of the whole project) and then read
   anew. Equal reads at the same time are one request. After a failure the last answer stays, with its
   time, and the host is asked again after 3 seconds. When the host says to wait, nothing is sent to it until then.
10. **Only Close waits for it.** A merge on the host is shown and starts nothing here: Close is still
    the user's. Once a user started it, a Close through a pull request goes by the pull requests of the
    branch and by the CI of the archive ([ADR 0050](0050-close-through-a-pull-request.md)).
11. **Access.** `spec.view` and, at the project scope, `repository.view`: the host's content is the
    repository's ([ADR 0039](0039-branch-commits-readable-with-repository-view.md)). The reads of the whole
    project, and of a branch by its name, need only `repository.view` (extended 2026-12-31). Every reader sees
    what the host account of the computer that runs SpecFlow may read. The one who runs it for others
    chooses that account.

## Consequences

- A project on GitHub shows its pull requests without configuration when the user is signed in to the
  GitHub CLI.
- One read of a pull request with up to 100 checks, or of up to 20 pull requests of a branch, costs one
  point of GitHub's 5,000 an hour. The reads of the whole project have costs of their own, see
  [ADR 0051](0051-repository-of-the-project.md#cost).
- An agent runs as the same user of the computer. It gets no token from SpecFlow, but it can run `gh`
  when its permissions allow that. This is as before.
- Not decided here: creating and merging a pull request (now [ADR 0048](0048-what-the-git-host-merges.md)),
  changing one, reviews and conflicts, webhooks.

## Rejected

- **`gh api` or `gh pr` for the requests.** Every read would start a process, a user with a variable
  would still need the program, and its output would replace GitHub's documented answer.
- **A token in the configuration, or a sign-in flow in SpecFlow.** Both make SpecFlow a store of
  secrets.
- **`GITHUB_TOKEN` without configuration.** It is often set for something else, with other rights, and
  names no host.
- **Asking an unknown host which product it is.** The remote of a cloned repository would decide where
  the computer sends requests.
- **A client library.** Two queries over `fetch` do not need one.
