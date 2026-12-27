---
id: reference.api.settings
type: reference
title: Settings HTTP API
status: current
scope: specflow
areas: [runtime, server, security, configuration]
tags: [settings, configuration, secrets, authorization]
read_when:
  - calling or changing GET /api/settings
  - reading a repository file or the instructions of an agent role for the Settings screen
  - adding a configuration key that the Settings screen should show
  - checking which configuration values the Runtime may return to a client
summary: >
  GET /api/settings returns the settings in use and where each comes from (project file, local file,
  product default or nothing), read only, for settings.view at the global scope. Which parts are
  read live, what restartRequired means and how secrets are kept out of the answer. Two more reads
  answer a Markdown file of the project folder and the skill an agent role works by.
related:
  - product.specflow.ui.settings
  - architecture.runtime.configuration
  - architecture.runtime.authorization
  - reference.configuration.authorization
  - reference.configuration.git-hosting
  - reference.api.openapi
---

# Settings HTTP API

| Read                                                                                        | Answer                                    | Operation                                   |
| ------------------------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------- |
| `GET /api/settings`                                                                         | How the running SpecFlow is set up        | `getSettings`                               |
| [`GET /api/settings/file?path=`](#a-markdown-file)                                          | One Markdown file of the project folder   | `getSettingsFile`                           |
| [`GET /api/settings/agent-roles/{roleId}/instructions`](#the-instructions-of-an-agent-role) | What an agent in a role is told to follow | `getSettingsAgentRolesByRoleIdInstructions` |

All three have the same access rule and `Cache-Control: no-store`.

`GET /api/settings` returns how the running SpecFlow is set up. It is read-only and requires
`settings.view` at the global scope `{}`: only the `admin` role has the capability, and the assignment
must have no scope. The answer covers the whole server (every user, sign-in, the host), so an
`admin` assignment limited to a project, a Specification or a Session gets `403`. The answer
has `Cache-Control: no-store`. The full response schema is in [OpenAPI](openapi.md), operation
`getSettings`.

## Values and their source

Each setting that the two configuration files can set has a `source`:

| `source`  | Meaning                                                                                   |
| --------- | ----------------------------------------------------------------------------------------- |
| `project` | Set in the committed `.nevo/config.yaml`                                                  |
| `local`   | Set in `.nevo/local/config.yaml` on the computer that hosts SpecFlow                      |
| `default` | Set in neither file; the product default is in use                                        |
| `unset`   | Nothing is in use, so there is no `value` (not set, or SpecFlow does not use what is set) |

With `local`, `projectValue` holds the project value that the local file replaces, when the project
sets one this answer can hold. `projectRefused` stands in its place when it cannot: a value of another
type, an empty text or an unknown section id. The value itself is then only in the YAML, unless it is
hidden there too. Other values that SpecFlow would refuse, such as a port that is too high, still come
as `projectValue`. With `project` and `local`, `defaultValue` holds the product default that the file
replaces: the value that would be in use if neither file set the key. The value and its source follow
the merge described in
[Runtime configuration](../../architecture/runtime/configuration.md#project-versus-local).

There is no `defaultValue` when:

- the product has no default: one of the two files must set `server.host`, `server.port` and
  `server.tlsEnabled`, the project file must set `signIn.mode` and `signIn.passwordEnabled`, and the
  addresses, models, certificate
  files, key variables and similar settings are simply not in use when they are not set;
- the default is decided elsewhere: `agents[].defaultModeId` by SpecFlow for each program and its model, and
  `agents[].executable` by looking for the program;
- `execution.agentInstructions` is set and the project folder has no `AGENTS.md`.

The default of `git.enabled` is off: Git is off in a project whose files have no `git` section. A project
file that has the section must set `enabled`, so removing that one key is an error, not a way to the
default.

`signIn.mode` and `signIn.passwordEnabled` always have the source `project`: the project file must set
them, and the local file cannot override them. Company sign-in providers and users are project-only and
have no `source`; roles are built into SpecFlow.

## What is read live

| Part                                                                                          | Read             |
| --------------------------------------------------------------------------------------------- | ---------------- |
| `git`, `definitions`                                                                          | On every request |
| `documentation.root`, `documentation.semantic.enabled`, `documentation.content` (`docs.yaml`) | On every request |
| Everything else, `ai.embeddings` and `ai.reranking` included                                  | At Runtime start |

The `docs` settings are read as the
[documentation reader](../configuration/documentation-and-embeddings.md) reads them. `docs.root` comes
only from the project file: a `docs.root` in the local file is used by the `nevo-specflow docs`
commands, not by the Runtime, so it can appear in the local YAML but is never the value in use.

`restartRequired` is `true` when the `runtime`, `specs`, `sessions` or `ai` section of either file
differs from what the Runtime loaded, or when a file can no longer be read.

## Hidden values

The Runtime removes secrets before it answers; a client never receives them.

- Password hashes and client secrets are not in the structured fields. The answer says only whether a client secret is present.
- An API key is described by the name of its environment variable and whether the variable has a value.
- `git.hosting.signIn` says whether the provider's program has a login for the host, or whether the
  configured variable is set. The Runtime asks the program for that and drops the token at once. It sends
  no request, so `signedIn` does not mean that the host accepts the token.
- The `yaml` of a configuration page is written from the parsed files, without comments. Only keys
  the Runtime lists as safe keep their value. A known secret keeps its name and shows `<hidden>`; for any
  other key the name is hidden too (`<hidden>`, `<hidden> 2` and so on).
- A configured URL that contains `@`, `?` or `#` is hidden, and in every other text of the
  answers, the text and YAML of definitions included, the user information of a URL
  (`https://user:password@host`) is replaced with `<hidden>`. Text that is not a valid URL, for example
  a password with an unescaped `/` or a space, is not recognized.

Definition files are shown in full apart from URL user information. Do not put secrets in them.

A new configuration key shows as `<hidden>` until it is added to the page that owns it in
`packages/specflow-runtime/src/features/settings/pages/`.

## Parts that cannot be read

A part that fails does not fail the request. `git`, `definitions` and `documentation.content` each
return `status: unavailable`, and a single invalid definition file is listed in
`definitions.problems`. `documentation.content` has the `reason` `docs-file` when `docs.yaml` is
invalid or a link on its path is refused, `folder` when `docs.root` is not an existing folder, and
`settings` when the `docs` section of a configuration file is invalid; in that case
`documentation.root` and `documentation.semantic.enabled` are `unset`. A `git.worktreesRoot` inside the
repository is `unset`, and the other Git settings stay. When the Git settings are refused,
`git.problem` says why in English, without values from the files; for invalid YAML it names only the
file and the line. The Runtime log names the part and an error code, without the error text, because
that text can quote the file.

The semantic search `state` is judged from the settings only: `configured` does not mean that the
embedding server answers. `missing-api-key` means that the variable of the embedding key has no value;
`missing-reranking-api-key` means the same for the reranking key: results found only by meaning cannot be
checked, so such a search falls back to words. A problem with the embedding endpoint is reported first.

A setting that is accepted but has no effect has no field and appears only in the YAML:
`additionalBuiltinPlugins` of Claude, and `ignoreUnknownFrames` of Codex.

`503 SETTINGS_UNAVAILABLE` is returned by a Runtime composed without configuration files. In demo mode
`git` is `unavailable` with the reason `not-served`, and `definitions` are the ones the demo uses.
The other parts show what the configuration files set, not what the demo runs: it starts no Sessions and
serves no project documentation.

## A Markdown file

`GET /api/settings/file?path=<path>` returns a file of the main project folder as it is now, in the
shape of the Session's file read (`WorkspaceFileContent`), so the same viewer shows it. The path is
relative to the project folder: an absolute path, a URL and any `..` are refused. Only Markdown (`.md`, `.mdx`) up to 1 MiB is answered, so `kind` is
always `text`, `tooLarge` is always `false` and `text` is always there. `size` is the size of the file;
the text can differ from it, because the user information of a URL is replaced with `<hidden>`.

The exclusions are those of the Session read: `.env*`, keys, `.nevo/local` and what `.nevoignore`
names. The scratch files in `.nevo/local/scratch`, which a Session shows, are refused here too.

A `*` or `**` of `.nevoignore` does not match a name that starts with a dot: `git.md` does not cover
`.nevo/agents/instructions/git.md`, nor does `secret/` cover `secret/.drafts/plan.md`. Write such a folder
out in the pattern. The Session read has the same limit.

A refusal is `{ error, code, reason }`: `code` is the one the Session read has, `reason` tells
apart what it covers.

| Status | `code`                         | `reason`                                                                                                              |
| ------ | ------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| 400    | `WORKSPACE_FILE_INVALID_PATH`  | `invalid-path`                                                                                                        |
| 403    | `WORKSPACE_FILE_ACCESS_DENIED` | `outside` (absolute, a URL or with a `..`), `excluded`, `link`, `not-a-file` (a folder), `not-markdown`, `unreadable` |
| 404    | `WORKSPACE_FILE_NOT_FOUND`     | `not-found`                                                                                                           |
| 409    | `WORKSPACE_UNAVAILABLE`        | `unreadable` (the project folder is not there)                                                                        |
| 413    | `WORKSPACE_FILE_TOO_LARGE`     | `too-large`                                                                                                           |

Every link is refused, also one that stays in the repository. A `403` without a `reason` is a missing
`settings.view`. A request without `path` gets the common request error (`400`, `FST_ERR_VALIDATION`).

## The instructions of an agent role

`GET /api/settings/agent-roles/{roleId}/instructions` says what an agent in a role is told to follow,
beside the shared instructions (`execution.agentInstructions` of `GET /api/settings`):

- `instructions`: the text written in the file of the role, absent when there is none;
- `skill`: the file its `profile` names, absent when the role names none.

A role can have both, one or neither. The files are read on every request, from the main project
folder: an agent works in the folder of its Specification, whose branch can have another version.

`skill.kind` says where the content of the skill is written:

| `kind`      | Meaning                                                                                         | Content               |
| ----------- | ----------------------------------------------------------------------------------------------- | --------------------- |
| `generated` | A file of `.nevo/agents/definitions` builds it, or it carries the mark of a file SpecFlow wrote | `definition`, `state` |
| `manual`    | Somebody wrote it                                                                               | `sections`            |
| `unknown`   | There is no text to tell from, and no definition builds it                                      | None                  |

The definition is found by the path: it builds `<skills folder>/<its id, with "-" for ":">/SKILL.md` in
`.agents/skills` and `.claude/skills`. An invalid definition whose id cannot be read is matched by its
file name, and a valid one wins over an invalid one for the same skill.

`skill.file.status` is `available`, `missing` or `unusable` with a `reason`:

- an agent cannot work by the file: `link`, `not-a-file`, `letter-case` (the role spells the path in
  another letter case than the file has);
- only Settings does not show it: `excluded`, `not-markdown`, `too-large` (over 1 MiB);
- `unreadable`: the operating system refused the read.

`skill.state` compares a generated file with what `nevo-specflow agents build` would write now, for
either `--content` mode:

| `state`    | Meaning                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------- |
| `current`  | The same                                                                                     |
| `outdated` | A build wrote it and would now write something else, usually because an instruction changed  |
| `edited`   | Changed after a build, or written over it; a build keeps such a file unless it has `--force` |
| absent     | Not known: no available file, or an unedited one without a valid definition                  |

`definition.status` is independent of the file, so the parts are there also when the skill is missing:

- `available`: `parts` in the order of the skill, and `documents`, the documents the agent must read
  first (id, title and path from the generated documentation index);
- `invalid`: `message` is technical and in English: the error `agents build` stops with, or why the file
  is not read. This read follows no link to a definition or to the documentation index, although the build
  does. One invalid definition does not affect the others. When `.nevo/agents/definitions` itself is a
  link, is not a folder or cannot be read, `file` names the folder, and every role with a skill in the two
  folders above whose name starts with `nevo-agents-` has this answer; the other roles are not affected;
- `built-in`: the skill `nevo-specflow`, which SpecFlow ships and `agents skill install` writes. It has no
  definition in the project, only its `sections`;
- `missing`: no definition builds the skill any more.

A part has its `title`, `description`, `appliesWhen` (absent: always), `required`, the `file` to edit,
its `text`, `delivery` (`text`: the skill holds the text; `link`: only a link to the file) and `usedBy`:
the other roles with the part, then the profiles with it that no role works by. `text` is the
instruction as its file is now, which is not what an outdated or an edited skill says, and is absent when
[the file read](#a-markdown-file) refuses the file. For a skill that is not current, `delivery` is what
a build in the same mode would do.

`.nevoignore` hides the text of a file, not the definition: a definition it names still gives the titles,
conditions and paths of its parts, as `GET /api/settings` shows the files of `.nevo/definitions`.

`sections` of a hand-written or a built-in skill are its headings of the first two levels, each with the Markdown under
it; deeper headings stay in the text. A section without a `title` is the text before the first heading.

`404 SETTINGS_AGENT_ROLE_NOT_FOUND`: no valid role has the id. `503 SETTINGS_UNAVAILABLE`: a Runtime
composed without configuration files, or a definitions folder that cannot be read. In demo mode the
roles are the ones the demo uses, and the files are those of the project folder it was started in.

### A skill problem in the list of roles

`definitions.agentRoles[].skillProblem` of `GET /api/settings` lets a client mark a role without this
read for each of them:

| `skillProblem`       | Meaning                                                                                                         |
| -------------------- | --------------------------------------------------------------------------------------------------------------- |
| `missing`            | `file.status` is `missing`                                                                                      |
| `unusable`           | `file.status` is `unusable` for a reason that stops an agent: `link`, `not-a-file`, `letter-case`, `unreadable` |
| `invalid-definition` | An agent can read the file, and `definition.status` is `invalid`                                                |

It is absent when there is no such problem, and also when the check itself failed (the log names the part
`agent-skills`). An outdated or an edited skill is not a problem here.
