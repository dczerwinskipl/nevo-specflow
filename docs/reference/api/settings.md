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
  - adding a configuration key that the Settings screen should show
  - checking which configuration values the Runtime may return to a client
summary: >
  GET /api/settings returns the settings in use and where each comes from (project file, local file,
  product default or nothing), read only, for settings.view at the global scope. Which parts are
  read live, what restartRequired means and how secrets are kept out of the answer.
related:
  - product.specflow.ui.settings
  - architecture.runtime.configuration
  - architecture.runtime.authorization
  - reference.configuration.authorization
  - reference.api.openapi
---

# Settings HTTP API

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
- The `yaml` of a configuration page is written from the parsed files, without comments. Only keys
  the Runtime lists as safe keep their value. A known secret keeps its name and shows `<hidden>`; for any
  other key the name is hidden too (`<hidden>`, `<hidden> 2` and so on).
- A configured URL that contains `@`, `?` or `#` is hidden, and in every other text of the
  answer, the text and YAML of definitions included, the user information of a URL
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
