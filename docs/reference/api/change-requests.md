---
id: reference.api.change-requests
type: reference
title: Pull requests HTTP API
status: current
scope: specflow
areas: [runtime, server, ui]
tags: [git, github, pull-request, ci, checks]
read_when:
  - calling or changing the change-requests endpoints
  - showing a pull request, its checks or the result of CI
  - showing whether a pull request can be merged, or a new one created
  - adding a provider of a Git host
summary: >
  Three reads of the project's Git host: the pull requests of a Specification's branch, one of them
  with its checks and error messages, and the current one of every active Specification. When there is
  nothing to read, how a failed read is answered, what the result of CI counts, whether the host would
  merge, when a new one can be created and how often to ask.
related:
  - adr.0046-pull-requests-of-the-git-host
  - adr.0048-what-the-git-host-merges
  - reference.configuration.git-hosting
  - architecture.runtime.authorization
  - reference.api.openapi
---

# Pull requests HTTP API

The API says "change request" for GitHub's pull request and GitLab's merge request. `provider.term` is
the word to show.

| Read                                               | Answer                                                           | Operation                                |
| -------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------- |
| `GET /api/specs/{specId}/change-requests`          | The ones of the Specification's branch, newest first, at most 20 | `getSpecsBySpecIdChangeRequests`         |
| `GET /api/specs/{specId}/change-requests/{number}` | One of them with its checks                                      | `getSpecsBySpecIdChangeRequestsByNumber` |
| `GET /api/change-requests`                         | The current one of each active Specification that has any        | `getChangeRequests`                      |

All need `repository.view` at the project scope. The first two also need `spec.view` on the
Specification; the third leaves out the ones the caller may not view. The answers have
`Cache-Control: no-store`. The schemas are in [OpenAPI](openapi.md).

The third gives the open one of the branch, also when a newer one is merged or closed, else the newest.
It looks at the three newest of each branch. It names the integration branch of each Specification
(`integration`), so that a merge into another branch can be told from one that brings the work in.

Pull requests from forks are left out. The integration branch, a protected branch and a detached HEAD
belong to no Specification, so they have none. An id of no Specification is 404 `SPEC_NOT_FOUND`, a
text that is no id 400 `SPEC_VALIDATION_ERROR`.

## Nothing to read

`status: unavailable` has a `reason`, and nothing was sent: `git-off`, `no-remote`, `switched-off`,
`unknown-host` or `unsupported` (with the `provider`). See
[Git host configuration](../configuration/git-hosting.md#which-host). The demo Runtime answers with
pull requests of its own from memory, in the same form, and asks no host.

## A host that cannot be read

The answer is still 200. `failure` says why the last read failed, and the rest is what was read before,
as of `readAt`, without `merge` and `create`: an old answer must not offer a merge or a new pull
request. Without `readAt` nothing was read yet.

| `failure.kind`                    | Meaning                                                                                       |
| --------------------------------- | --------------------------------------------------------------------------------------------- |
| `no-credentials`                  | No sign-in. `signIn` has the `command` to run or the name of the `variable` to set            |
| `auth`                            | The host refused the token. `signIn` as above                                                 |
| `forbidden`, `not-found`          | The account may not read the repository, or there is none                                     |
| `rate-limited`                    | The host said to wait. SpecFlow sends nothing to it before `retryAt`                          |
| `unreachable`, `timeout`, `other` | No connection or an error of the host, no answer in 10 seconds, an answer SpecFlow cannot use |

One pull request the host cannot give does not take the others away: the list of all Specifications
leaves its Specification out, and a single read of it fails with `other`.

## The result of CI

`ci` counts the checks the base branch requires (`required: true`), or all of them in a repository that
requires none. `passed` of `total` includes skipped checks.

| `ci.result`   | Meaning                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------ |
| `none`        | The repository has no checks                                                                     |
| `not-started` | No check has reported yet                                                                        |
| `running`     | A check that counts runs or can still come                                                       |
| `failed`      | One failed or was cancelled, even if others still run                                            |
| `passed`      | All passed or were skipped                                                                       |
| `waiting`     | Nothing runs, and one waits for a person, another service or a required report that did not come |

`ci.seconds` is the time in which at least one check ran, so the time between two runs does not count.
Without `ci` the checks, or which of them are required, could not be read; show no result then.

## Merging

`merge` of an open pull request is the host's own answer to whether it can be merged now
([ADR 0048](../../architecture/decisions/0048-what-the-git-host-merges.md)). It is absent when required CI
is the only thing missing (`ci` says it) and when the host could not be read.

| `merge.state`        | Meaning                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| `ready`              | The host allows it, and CI passed or there is none                                                            |
| `allowed-without-ci` | The host allows it, and CI has not passed: `ci` is `unfinished` or `failed`, or absent when it cannot be read |
| `blocked`            | The host refuses it, for the reasons in `blockers`                                                            |
| `checking`           | The host still works it out                                                                                   |
| `queued`             | It waits in the merge queue, at `position`                                                                    |
| `auto`               | Auto-merge is set on the host                                                                                 |
| `not-permitted`      | The signed-in `account` may not merge                                                                         |
| `stacked`            | Part of a stack: a merge would also merge the open ones below it                                              |

The three answers about CI and the rules of the host:

```json
{ "state": "allowed-without-ci", "ci": "unfinished", "blockers": [] }
{ "state": "allowed-without-ci", "ci": "failed", "blockers": [] }
{ "state": "blocked", "blockers": [{ "kind": "review", "approvals": { "given": 1, "required": 2 } }] }
```

`blockers` are in the order to show them: `draft`, `conflict`, `changes-requested`, `behind`, `review`,
`conversations`, `other`. `behind` and `conversations` are there only when the host requires them.
`other` is a refusal that nothing SpecFlow can read explains. `review` without
`approvals` needs somebody's review rather than one more, for example a code owner's.

A check that only waits for a person or another service does not count against `ready` when the base
branch requires others and all of those passed. Without required checks it makes `merge.ci` `unfinished`, also
beside `ci.result: passed`: it can be a build that still runs.

`headCommit` is the commit the answer is about, `commits` how many the pull request brings, `methods`
the allowed ones with the title of a squash commit, `defaultMethod` the one to offer first. `via: queue`
means that a merge adds it to the merge queue.

`headline` is the one thing to say where there is room for one, most urgent first: for example
`ci-failed` before `conflict`, and `conflict` before `ci-running`.

## Creating

`create` in the list of a Specification says whether a new pull request of its branch makes sense.

| `create`        | Meaning                                                                                |
| --------------- | -------------------------------------------------------------------------------------- |
| `available`     | There is code to propose, and it is pushed or can be                                   |
| `agent-working` | It needs a push first, and a push waits for the agent                                  |
| `update-first`  | New work after a squash or rebase merge that the branch does not have: update it first |
| `nothing-new`   | No code to propose: only SpecFlow's records, or nothing after the merged pull request  |

It is absent when a pull request is open, when a push could not send it (a diverged or protected branch), when the repository is a fork, for a
caller without `spec.push-branch`, and when the host could not be read. It is worked out from the last
fetch.

`behind` beside it counts the commits of the `integration` branch that the branch does not have, which
is what Update branch brings. It comes from Git as of the last fetch, so it is there also when the host
could not be read, and it can be 0 beside a pull request whose merge was not fetched yet.

## Checks

A check has a `name`, a `group` (the workflow), `required`, a `state`, its times and a `url`. `expected`
is a required check that has not reported, only while the pull request is open. Of a check that ran
twice the newer run counts. A run for the push and one for the pull request are two checks. Checks with
the same name have different groups, for example `CI (push)` and `CI (pull_request)`.

A failed check has `notes` when the host has error messages that say more than an exit code: at most
five, those about files first. They come with the checks, without a second request. Without `notes` the
log at `url` is all there is.

`skipHint` is present when the checks one file defines ran for more than two minutes, the pull request
changes only `specs/`, and that file does not name the folder. `skipHint.file` is its name, `ci.yml`.
`skipHint.required` says that a check
of it is required: a path filter would then block the merge, and the jobs need a condition instead.

Texts come from the host. They have no control characters and a bounded length, and must be shown as
plain text.

## How often to ask

An answer is repeated for 15 seconds or until a fetch moves the project's integration branch, the one of all Specifications for a minute, a failure for 3
seconds (a missing sign-in not at all), and equal reads at the same time share one request. Ask when the
page opens or gets the focus back. Ask in between, not more often than every 15 seconds (every minute
for the list of all Specifications), only while a check is `queued` or `running` and the page is visible.
Between two stages of a workflow nothing may be queued or running for a moment, and `ci.result` is
`waiting`. So go on asking for a short time, about two minutes, while a required check is still
`expected`. The same time is enough for `not-started`.

GitHub gives an account 5,000 points an hour. Each of these reads costs one; the list of Specifications
costs more only with many branches.
