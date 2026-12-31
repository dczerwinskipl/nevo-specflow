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
  - creating or merging a pull request, or marking a draft as ready
  - adding a provider of a Git host
summary: >
  Reads and writes of the project's Git host. The pull requests of a Specification's branch, one of them
  with its checks and error messages, the current one of every active Specification, how a failed read
  is answered, what the result of CI counts and how often to ask. Creating a pull request with its
  push, marking a draft as ready and merging: what a request names, each result, what an unknown one
  means and when the request can be sent again.
related:
  - adr.0046-pull-requests-of-the-git-host
  - adr.0048-what-the-git-host-merges
  - adr.0051-repository-of-the-project
  - reference.configuration.git-hosting
  - architecture.runtime.authorization
  - reference.api.openapi
---

# Pull requests HTTP API

The API says "change request" for GitHub's pull request and GitLab's merge request. `provider.term` is
the word to show.

| Read                                                              | Answer                                                           | Operation                                             |
| ----------------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------- |
| `GET /api/specs/{specId}/change-requests`                         | The ones of the Specification's branch, newest first, at most 20 | `getSpecsBySpecIdChangeRequests`                      |
| `GET /api/specs/{specId}/change-requests/{number}`                | One of them with its checks                                      | `getSpecsBySpecIdChangeRequestsByNumber`              |
| `GET /api/specs/{specId}/change-requests/{number}/squash-message` | [The text of a squash commit](#the-text-of-a-squash-commit)      | `getSpecsBySpecIdChangeRequestsByNumberSquashMessage` |
| `GET /api/change-requests`                                        | The current one of each active Specification that has any        | `getChangeRequests`                                   |

All need `repository.view` at the project scope. The ones of a Specification also need
`spec.view` on it; the last one leaves out the ones the caller may not view. The answers have
`Cache-Control: no-store`. The schemas are in [OpenAPI](openapi.md).

The last one gives the open one of the branch, also when a newer one is merged or closed, else the newest.
It looks at the three newest of each branch. It names the integration branch of each Specification
(`integration`), so that a merge into another branch can be told from one that brings the work in.

`headCommit` of a pull request is its newest commit at the host. The reads of one Specification also
give `range` (`base` and `head`), what the pull request brings, for
[the changes read of a range](specification-documents.md#write-and-observe-commits). It is there only when
both commits are in this repository and readable; nothing is fetched for it, so without it link to `url`.

Pull requests from forks are left out here. The integration branch, a protected branch and a detached HEAD
belong to no Specification, so they have none. An unfinished rebase detaches HEAD too, but its branch is
known: its pull requests are read, marked as ready and merged as before, and none is created. An id of no Specification is 404 `SPEC_NOT_FOUND`, a
text that is no id 400 `SPEC_VALIDATION_ERROR`.

These are for writing to the host. They are for the user: agents have no way to them.

| Route                                                             | What it does                                                        | Operation                                             |
| ----------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------- |
| `GET /api/specs/{specId}/change-requests/new`                     | Reads what the form to create starts with                           | `getSpecsBySpecIdChangeRequestsNew`                   |
| `POST /api/specs/{specId}/change-requests`                        | [Creates one](#creating), with a push                               | `postSpecsBySpecIdChangeRequests`                     |
| `GET /api/specs/{specId}/change-requests/new/{operationId}/stage` | Reads [the stage](#the-stage-of-a-creation) of a creation that runs | `getSpecsBySpecIdChangeRequestsNewByOperationIdStage` |
| `POST /api/specs/{specId}/change-requests/{number}/ready`         | [Ends a draft](#ready-for-review)                                   | `postSpecsBySpecIdChangeRequestsByNumberReady`        |
| `POST /api/specs/{specId}/change-requests/{number}/merge`         | [Merges it](#merging)                                               | `postSpecsBySpecIdChangeRequestsByNumberMerge`        |

All but the last one need `spec.push-branch` and the last one `spec.merge-change-request`, each on every
Specification of the checkout, and all need `repository.view`. `can` in the list of a Specification
says which of the two the caller has (`push`, `merge`).

A branch that belongs to no Specification has the same reads and writes by its name, under
`/api/repository/branch/change-requests…?branch=`. They answer in the same way, with these differences:

- `repository.view` and the capability of a write are needed at the project scope. An assignment for one
  Specification only is not enough.
- The body of a creation repeats the branch. Another one than in `branch` is 400 `BRANCH_UPDATE_INVALID`.
- Creating is 409 `BRANCH_BLOCKED` with `blockers`, before the host is asked, for the integration branch, a
  protected one, one of an active Specification and one with a name SpecFlow does not take. `create` is
  absent then.
- Ending a draft, merging and closing send nothing from this computer, so the host decides, also for these
  branches.
  They are 409 `BRANCH_BLOCKED` in two cases. The branch has an active Specification of this computer whose
  files can be read, and its folder is there and on the branch or rebasing it: then the page of the
  Specification does both. Or a Close of
  such a Specification has still something to do. `can` offers nothing then. Where the folder was deleted or
  is on no branch, or the files of the Specification cannot be read, its page cannot merge, so this one does.
  In every other case `can.push` and `can.merge` are the rights of the caller, and `can.push` without
  `create` is only for ending a draft.
- The title and the description start from the commits of the branch, and every file counts as something
  to propose, also under `specs/`.
- An open one in the list has `integrated` when the integration branch, as of the last fetch, has all of its
  work. `headCommit` is the commit this is true for, and `localCommits` counts the commits that only the local
  branch has. Without `integrated` it is not so, or not certain.
- Such a one can be closed without a merge.

`POST /api/repository/branch/change-requests/{number}/close?branch=` with `{ headCommit }` needs
`spec.merge-change-request`. It fetches, asks the host again and repeats the check before it closes the pull
request, and deletes no branch
([ADR 0051](../../architecture/decisions/0051-repository-of-the-project.md), decisions 15 to 17). The
`result` is:

| `result`     | Meaning                                                                      |
| ------------ | ---------------------------------------------------------------------------- |
| `closed`     | It is closed, now or since before                                            |
| `merged`     | Somebody merged it meanwhile                                                 |
| `not-closed` | It is still open, and `reason` says why                                      |
| `unknown`    | The host did not answer the request to close it. Read the pull request again |

| `reason`        | Why it is still open                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------- |
| `host-failure`  | The host could not be asked; `failure` says what happened                                      |
| `not-fetched`   | The remote could not be fetched                                                                |
| `new-commits`   | Its newest commit is not `headCommit`                                                          |
| `other-base`    | It is not to be merged into the integration branch                                             |
| `empty`         | It changes no file                                                                             |
| `work-missing`  | The integration branch lacks some of the work, or it was taken back                            |
| `not-confirmed` | Nothing can tell: a commit is not here, or the integration branch changed the same files since |
| `refused`       | The host refused it                                                                            |

While SpecFlow merges or closes the same pull request it is 409 `CHANGE_REQUEST_BUSY`.

The whole project has a read of its own, `GET /api/repository/change-requests`, for `repository.view` at the
project scope. It lists the open pull requests, those of forks too, with CI of the integration branch, and
says of each local branch whether it was merged (`merges`). Use an entry of `merges` only when `name` and
`head` are the ones `GET /api/repository` gives for the branch now. For any other branch or commit it is
unknown whether it was merged ([ADR 0051](../../architecture/decisions/0051-repository-of-the-project.md)).

From the start of a [Close](specflow-specification-operations.md#close) until it is cancelled or over,
SpecFlow alone settles the pull requests of the branch. `can` and `create` offer nothing then, and
creating, ending a draft and merging are 409 `CHANGE_REQUEST_BUSY` with `reason: "closing"` before the host
is asked. A Close through a pull request is over in this sense when the local integration branch has the
archive, and a local one also when it ended as `archived-not-merged`. When the state of the Closes cannot
be read, nothing is refused for this reason.

## Nothing to read

`status: unavailable` has a `reason`, and nothing was sent: `git-off`, `no-remote`, `switched-off`,
`unknown-host` or `unsupported` (with the `provider`). See
[Git host configuration](../configuration/git-hosting.md#which-host). The demo Runtime answers with
pull requests of its own from memory, in the same form, and asks no host.

## A host that cannot be read

The answer is still 200. `failure` says why the last read failed, and the rest is what was read before,
as of `readAt`, without `merge` and `create`: an old answer must not offer a merge or a new pull
request. Without `readAt` nothing was read yet.

| `failure.kind`                    | Meaning                                                                                                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no-credentials`                  | No sign-in. `signIn` has the `command` to run or the name of the `variable` to set                                                                      |
| `auth`                            | The host refused the token. `signIn` as above                                                                                                           |
| `forbidden`, `not-found`          | The account may not read the repository, or there is none                                                                                               |
| `moved`                           | Only of creating, its form (`GET …/new`) and merging: the repository was renamed or moved. The host did nothing. Update the URL of the project's remote |
| `rate-limited`                    | The host said to wait. SpecFlow sends nothing to it before `retryAt`                                                                                    |
| `unreachable`, `timeout`, `other` | No connection or an error of the host, no answer in 10 seconds, an answer SpecFlow cannot use                                                           |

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

## Whether it can be merged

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
branch requires others and all of those passed. Without required checks it can be a build that still
runs: `ci.result` is then `waiting` and `merge.ci` `unfinished`.

`headCommit` is the commit the answer is about, `commits` how many the pull request brings, `methods`
the allowed ones, `defaultMethod` the one to offer first. `via: queue` means that a merge adds it to the
merge queue, which chooses the text of the commit itself.

`headline` is the one thing to say where there is room for one, most urgent first: for example
`ci-failed` before `conflict`, and `conflict` before `ci-running`.

## The text of a squash commit

`GET …/{number}/squash-message` gives the text a squash of the pull request gets. Read it when the user is
about to merge and send it back with the [merge](#merging):

```json
{
  "status": "available",
  "provider": { "id": "github", "name": "GitHub", "term": "pull-request" },
  "readAt": "2026-12-29T12:00:00.000Z",
  "message": {
    "headCommit": "3f0c…",
    "commitTitle": "feat: Orders (#12)",
    "commitBody": "Orders can be paid later.\n\nCloses #9\n\nCo-authored-by: Ann <ann@example.com>"
  }
}
```

- `headCommit` is the newest commit the text is about. When it is not the `headCommit` of the merge, read
  the pull request and the text again: a new commit can have another author. That read is sent to the host,
  also within the 15 seconds in which an answer is repeated.
- `commitTitle` is the title of the pull request with its number.
- `commitBody` is the description with `\n` as line breaks, without control characters and without HTML
  comments that begin a line. Pictures, lists, `Closes #9` and comments in code stay.
- `Co-authored-by` lines name the authors and co-authors of the commits since the last merged pull
  request of the branch into the same base, without who opened the pull request and without the address
  the Engine commits with. When the description ends with trailers, the lines follow them.
- `""` means that the commit has only its title.
- Title, an empty line and body have at most 65,000 bytes in UTF-8, counted as the merge counts them, so
  the merge accepts the text. A longer description is cut and ends with "…"; the trailers after it stay.
  Its first 1,000 bytes stay too: when there is no room for all co-authors, the last lines are left out.
- `authorsIncomplete: true` says that a co-author can be missing. The text can be used all the same. The
  reason is one of these:
  - A part of the commits could not be read.
  - GitHub gives no more than the newest 250, there are more, and none of the 250 was merged before. When
    one was, the others are taken for older and nothing is said.
  - There was no room for all co-authors.

The answer is not kept and not repeated, because the next commit can have another author. With a `failure`
there is no `message`. Access, `status`, `failure` and 404 are the ones of the read of one pull request.
It answers for any pull request of the branch, also where a squash is not allowed: `merge.methods` says that.

## When a new one makes sense

`create` in the list of a Specification says whether a new pull request of its branch makes sense.

| `create`        | Meaning                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| `available`     | There is code to propose, and it is pushed or can be                                                                  |
| `agent-working` | It needs a push first, and a push waits for the agent                                                                 |
| `update-first`  | The branch does not have the squash or rebase merge of an earlier one: update it first                                |
| `pull-first`    | The remote has commits of the branch that are not here: pull them first                                               |
| `nothing-new`   | No code to propose, here or on the remote's branch: only SpecFlow's records, or nothing after the merged pull request |

`update-first` needs new work. When the host merged a commit that is not here, for example one that
somebody added there, nobody can tell whether there is new work, and it is `update-first` too. Opening
Update branch fetches that commit.

`create` is absent when any pull request of the branch is open, whatever its base is, so neither the list
nor the form offers a new one then. It is absent too while the branch is rebased, when a push could not
send it (a protected branch), when the repository is a fork, for a caller without `spec.push-branch`, and
when the host could not be read. It is worked out from the last fetch.

`behind` beside it counts the commits of the `integration` branch that the branch does not have, which
is what Update branch brings. It comes from Git as of the last fetch, so it is there also when the host
could not be read, and it can be 0 beside a pull request whose merge was not fetched yet. After a merge
`create`, `behind` and `integration` say together what is next: update the branch first, or nothing.

## Creating

`GET …/new` gives the texts of the form. `form` is there only with `create: available`.

```json
{
  "status": "available",
  "provider": { "id": "github", "name": "GitHub", "term": "pull-request" },
  "create": "available",
  "form": {
    "branch": "feat/orders",
    "head": "3f0c…",
    "base": "main",
    "push": { "kind": "new-branch", "commits": 4 },
    "title": "feat: Orders",
    "description": "## Summary\n…"
  }
}
```

`title` is the Specification's, or the one of the only Task finished since the last merged pull
request, with `feat: ` where most of the last 20 titles on the integration branch have a type.
`description` is the repository's pull request template with the titles of the finished Tasks. With a
`failure` beside `form` the template could not be read. The failure `moved` without `form` says that the
host would take no new pull request at the address of the remote. Both are for the user to change. They have
nothing from Sessions, no names of people and no paths of the computer.

The request to create repeats `branch`, `head` and `base`, and has the `title`, the `description`,
`draft` and an `operationId`, a new UUID for each attempt. `push` is the `kind` the user saw. Without it nothing is pushed. The commit is compared with the
one the host has just before. After a push it is compared again: the host may then still name the commit
from before the push, and any other than these two is refused. GitHub takes no commit here, so a commit
pushed after that is in the pull request.

| `result`      | Meaning                                                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `created`     | `changeRequest` has its `number`, `reference`, `title` and `url`                                                                                        |
| `exists`      | One of the branch into `base` is open already, and none was created. `changeRequest` when it could be read                                              |
| `not-created` | For the `reason`: `host-failure` (with `failure`), `drafts-not-supported`, `nothing-new`, `base-not-found`, `branch-not-found`, `not-open` or `refused` |
| `unknown`     | The host was asked and did not answer, so it can exist                                                                                                  |

`pushed` says whether commits were sent. They stay on the remote whatever the result is. SpecFlow
repeats no step, and the same request can be sent again after every result: an open pull request is
found first, and the host refuses a second one of a branch into the same base. One into another base does
not count here: none is offered beside it ([above](#when-a-new-one-makes-sense)), but one that was opened
after the form was read does not stop the request. After `branch-not-found` SpecFlow fetches, so the next
form offers to push the branch again.

A refusal is a 409 unless the table says otherwise, and then no pull request was asked for. With
`pushed: true` in the error the push went through before it, whatever the `code` is, also `PUSH_FAILED`:
the commits stay on the remote, and the same request does not push them again. Without it nothing was sent,
or after `PUSH_FAILED` it is not known.

| `code`                       | Meaning                                                                                                                                                                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CHANGE_REQUEST_STALE`       | The branch, its commit or the integration branch is another one now, here or on the host. Read the form again                                                                                                                                   |
| `CHANGE_REQUEST_UNAVAILABLE` | None makes sense now. `reason` is a state of `create`, `fork` or why there is no host. It is `pull-first` also when new commits of the host's branch are found only now; SpecFlow has fetched them. Without it a push could not send the branch |
| `CHANGE_REQUEST_BUSY`        | Another request creates one of the branch, or with the `reason` `closing` the Specification is being closed                                                                                                                                     |
| `PUSH_CONFIRMATION_REQUIRED` | It needs a push that `push` does not allow                                                                                                                                                                                                      |
| `PUSH_…`                     | The push failed, as in a push of the branch. 503 `PUSH_FAILED` also when the host has another commit and the remote cannot be fetched, then with `pushed: true` if that was after the push                                                      |

### The stage of a creation

A creation can take minutes. `GET …/new/{operationId}/stage` says what it does now:

```json
{ "operationId": "7b0d…", "stage": "pushing" }
```

| `stage`    | Meaning                                                                                                                                            |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checking` | Reads the branch, here and on the host                                                                                                             |
| `pushing`  | Fetches the remote and sends the commits. Only when commits have to be sent; when the fetch shows that the remote has them by now, nothing is sent |
| `creating` | Looks at the host once more after a push and creates the pull request                                                                              |
| `unknown`  | The Runtime runs no creation of the Specification with this id: it has not come yet, ended, or was restarted                                       |

`unknown` is no failure, and a stage never says how a creation ended: its own answer does. The access is
that of creating, also on every Specification of the checkout. The stage is kept in memory while the
request runs, so reading it starts no Git process and asks no host. Read it every half second at most,
and only while the request is in flight.

## Ready for review

The answer is `ready`, also when it was no draft, `not-changed` with a `reason`, or `unknown` when the
host did not answer. Sending it again is safe. A number that is no pull request of the branch is 404
`CHANGE_REQUEST_NOT_FOUND`, here and in a merge.

## Merging

The request names what the user saw and confirmed: `headCommit`, `base`, `via` and `method` of `merge`,
and for a squash the `commitTitle` and `commitBody` of [its text](#the-text-of-a-squash-commit). With `via: queue` there is no method. With `allowed-without-ci` it
MUST also name the state of CI in `withoutCi`: `merge.ci`, or `unknown` when that is absent.

```json
{
  "headCommit": "3f0c…",
  "base": "main",
  "via": "merge",
  "method": "squash",
  "commitTitle": "feat: Orders (#12)",
  "commitBody": "Orders can be paid later.",
  "withoutCi": "failed"
}
```

The squash commit gets exactly this title and body, also when the title or the description of the pull
request was changed since they were read. Both are required; `commitBody` may be empty. Control
characters other than a tab and `\n` in the body are 400. A title and body of more than 65,000 bytes
together are 400 `COMMIT_MESSAGE_TOO_LONG`, because GitHub would cut them.

SpecFlow reads the pull request anew and compares. The host gets the commit too and refuses another
one. A base branch or a state of CI that changes after that read is not compared again by SpecFlow. The
host still applies its own rules, so a required check that fails then stops the merge; one that is not
required does not. On GitHub Enterprise Server it may not stop a merge by an administrator. The host is
never asked to bypass a rule.

| `result`        | Meaning                                                                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `merged`        | The host says so. Also when it was merged before, by anybody. `headCommit` is there when that is known to have been another commit than the confirmed one |
| `queued`        | It is in the merge queue                                                                                                                                  |
| `not-merged`    | Surely not merged, for the `reason` below                                                                                                                 |
| `other-merge`   | The host runs a merge that was asked for with another commit or `method`                                                                                  |
| `not-confirmed` | Still open after two minutes. The host can still merge it                                                                                                 |
| `unknown`       | The host does not answer, so it can be merged. Read it again                                                                                              |

| `reason`       | Meaning                                                                      |
| -------------- | ---------------------------------------------------------------------------- |
| `new-commits`  | The newest commit is not `headCommit`                                        |
| `changed`      | The base branch, the methods or the use of a queue changed                   |
| `ci-changed`   | CI has not passed, and `withoutCi` is missing or names another state         |
| `blocked`      | The host does not allow it: see `merge.blockers`, or `ci` without `merge`    |
| `checking`     | The host still works it out                                                  |
| `not-open`     | It is closed                                                                 |
| `refused`      | The host refused it for a reason it gives only as a text                     |
| `host-failure` | The host could not be read or did not accept the request. `failure` says why |

`changeRequest` beside the reason is the pull request as it is now, so the user can decide again without
another read. It is absent when it could not be read.

The merge is asked for once and then watched, so the request can last over two minutes. After
`not-confirmed` or `unknown` the same request can be sent again: a merge that still runs is found and
not asked for twice. While one runs in SpecFlow, another request is 409 `CHANGE_REQUEST_BUSY`; while the
Specification is being closed it is the same code with `reason: "closing"`. After
`merged` the remote is fetched, so `behind` counts the merge. No branch is deleted and the
Specification stays open. The pull request of an archive is not merged by this route: the
[Close](specflow-specification-operations.md#close) does it by itself.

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

An answer is repeated for 15 seconds, the one of all Specifications for a minute and a failure for 3
seconds (a missing sign-in not at all). That ends early when a fetch moves the project's integration
branch, and after a push, a new pull request, the end of a draft or a merge from the Runtime. A push from
the CLI or a terminal does not end it. Equal reads at the same time share one request. Ask when the
page opens or gets the focus back. Ask in between, not more often than every 15 seconds (every minute
for the list of all Specifications), only while a check is `queued` or `running` and the page is visible.
Between two stages of a workflow nothing may be queued or running for a moment, and `ci.result` is
`waiting`. So go on asking for a short time, about two minutes, while a required check is still
`expected`. The same time is enough for `not-started`.

GitHub gives an account 5,000 points an hour. Each of these reads costs one, and the text of a squash
commit two for each 100 commits of the pull request, at most six; the list of
Specifications costs more only with many branches.
