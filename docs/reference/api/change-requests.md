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
  - adding a provider of a Git host
summary: >
  Three reads of the project's Git host: the pull requests of a Specification's branch, one of them
  with its checks and error messages, and the current one of every active Specification. When there is
  nothing to read, how a failed read is answered, what the result of CI counts and how often to ask.
related:
  - adr.0046-pull-requests-of-the-git-host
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
as of `readAt`. Without `readAt` nothing was read yet.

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
| `not-started` | No check has reported. A repository without CI looks the same                                    |
| `running`     | A check that counts runs or can still come                                                       |
| `failed`      | One failed or was cancelled, even if others still run                                            |
| `passed`      | All passed or were skipped                                                                       |
| `waiting`     | Nothing runs, and one waits for a person, another service or a required report that did not come |

`ci.seconds` is the time in which at least one check ran, so the time between two runs does not count.
Without `ci` the checks, or which of them are required, could not be read; show no result then.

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

An answer is repeated for 15 seconds, the one of all Specifications for a minute, a failure for 3
seconds (a missing sign-in not at all), and equal reads at the same time share one request. Ask when the
page opens or gets the focus back. Ask in between, not more often than every 15 seconds (every minute
for the list of all Specifications), only while a check is `queued` or `running` and the page is visible.
Between two stages of a workflow nothing may be queued or running for a moment, and `ci.result` is
`waiting`. So go on asking for a short time, about two minutes, while a required check is still
`expected`. The same time is enough for `not-started`.

GitHub gives an account 5,000 points an hour. Each of these reads costs one; the list of Specifications
costs more only with many branches.
