---
id: reference.providers.antigravity
type: reference
title: Antigravity Session provider
status: current
scope: specflow
areas: [ai, runtime, security, configuration]
tags: [antigravity, providers, sessions, mcp, hooks, limits, telemetry]
read_when:
  - enabling or reviewing the Antigravity Session adapter
  - checking account binding, private configuration or file guards
  - changing Antigravity hooks, MCP questions, workspace discovery or Stop handling
  - changing how Antigravity plan limits are read (`agy usage --json`)
summary: >
  Antigravity adapter enablement, consumer keyring login, native modes, private profile,
  hook-enforced file and command permissions, private MCP questions and workspace discovery,
  Stop continuation, settlement and durable limits, and plan limits read with `agy usage --json`.
related:
  - reference.providers.compatibility
  - reference.protocols.session-provider-driver
  - reference.api.sessions
  - architecture.ai.provider-boundary
  - architecture.ai.provider-process-ownership
---

# Antigravity Session provider

Code: `features/sessions/providers/antigravity/` plus the shared question transport in
`features/sessions/interactions/mcp/`. The adapter uses the existing driver, Engine execution
admission and settlement, SQLite lifecycle and HTTP/SSE contracts. It adds no lifecycle authority,
credential broker or global MCP installation.

## Enablement

```yaml
# .nevo/config.yaml (committed): the project allows Antigravity
sessions:
  enabled: true
  providers:
    antigravity:
      enabled: true
```

```yaml
# .nevo/local/config.yaml (this workstation; optional)
sessions:
  providers:
    antigravity:
      # enabled by default once allowed; `enabled: false` turns it off on this machine
      # optional absolute native executable; default: discovered on PATH, then
      # %LOCALAPPDATA%/agy/bin/agy.exe
      executable: C:/Users/example/AppData/Local/agy/bin/agy.exe
```

Windows x64 consumer CLI only. Models come from bounded no-input CLI discovery in a disposable
profile that sends no user event.

## Modes and effort

| Mode ID        | Native mode    | Effect authority  |
| -------------- | -------------- | ----------------- |
| `accept-edits` | `accept-edits` | `workspace-write` |
| `plan`         | `plan`         | `workspace-write` |
| `unrestricted` | `accept-edits` | `unrestricted`    |

Agent (`accept-edits`) is the default. [Plan](#plan) is not read-only, so it also requires
`workspace-write` and Engine admission. Effort overrides are unavailable until a native catalogue
contract establishes supported values; no effort is inferred from model names.

Every mode launches with `--disable-slash-commands`, so the text of a message or a brief reaches the
model as written.

`unrestricted` is opt-in and launches with `--dangerously-skip-permissions` and
`allowNonWorkspaceAccess: true`. It allows host file tools and commands without owner permission
prompts. The Runtime hook still binds each operation to the active conversation and workspace,
requires tools declared at initialization, validates command arguments and protects active
`.agents` execution configuration files.

### Plan

Three separate things make up a Plan Turn:

- **The instruction.** SpecFlow puts its own note before the message ("Note from SpecFlow, not from the
  owner"): answer with a plan and change nothing in this Turn. The person sees the plan as the answer. The
  note is an instruction to the model and limits nothing.
- **The limits.** The Runtime enforces them, whatever the model does:

  - File changes are refused. The `PreToolUse` hook denies the file tools SpecFlow admits in the other
    modes and tells the agent to put the plan in its answer. The CLI's other tools that change files, such
    as `sed_file` and `notebook_edit`, are denied in every mode, without that reason.
  - Of the Turn's allowlist, only reads run without the owner: the commands that `AGENT_COMMANDS` places as
    `read` or `brokered-read` (`workflow brief`, `workflow actions`, `docs get`, …), and only without output
    into a file. Every other command, listed or not, waits for the owner's answer, which holds for that one
    call. There is no answer that allows a command for longer.
  - A step cannot be finished. The agent broker refuses `workflow finish` for a Plan Turn, so the way the
    command is written and the owner's approval of it change nothing. The hook refuses a command it
    recognises as the finish before that, so that the owner is not asked about it. Both tell the agent that
    the owner must switch the mode.

- **What stays possible.** A command the owner approves runs with the owner's account permissions and can
  change files. It can also go around the broker, for example by dropping the Turn's variables
  ([ADR 0026](../../architecture/decisions/0026-agent-step-execution.md), D20). Plan is therefore no
  sandbox and no read-only boundary: read a command before approving it.

The CLI's own Plan mode also has two halves, and `--mode plan` starts both:

- **Its question before each file change is used.** It stays active with `--disable-slash-commands`, although
  the CLI then prints that `--mode plan` has no effect. A headless run has nobody to ask, so the CLI refuses
  the change. This holds only while no permission rule allows the change: with file edits allowed in the
  profile, the same flags changed the code in 3 of 3 runs (#515). SpecFlow's settings hold no such rule, but
  the hook is what SpecFlow relies on. The hook also has to answer first: after a refusal by the CLI the
  file stayed reserved and the Turn ended with an unknown outcome.
- **Its instruction is not used.** The CLI puts `/plan` before the message, and slash command expansion adds
  the text of that command. SpecFlow's note takes its place, for three reasons:

  - With expansion on, a message is not literal (table below), and no way to escape it was found.
  - A message that starts with `/` gets no plan instruction, not even when it is a path such as
    `/src/a.ts`.
  - The plan goes to `brain/<conversation>/implementation_plan.md` in the private home, which the hook does
    not let the agent write and the person cannot open. The answer only links to it.

**A workflow step in Plan.** A step runs in Plan when its Session is saved in Plan, when
`defaultModeId: plan` applies to a new Session, or when the owner writes in Plan during an open attempt. The
note then stands before the whole brief: the agent answers with a plan for the step, the attempt stays open,
and the next Turn in Agent carries it out and finishes the step. The end of the Plan Turn is `no-result`, as
for any agent that waits for the owner: the attempt reads "Waiting for your answer", and automation leaves
the Task to the owner. With `defaultModeId: plan` every new agent of a step stops there once, automated ones
included. Resuming without a message keeps the mode of the Session, so it only plans again.

Evidence (2026-12-28, Windows x64, Antigravity CLI `1.6.4`, `--input-format stream-json`). The rows on
expansion are the user input the CLI stored for the model; the connection was cut before the request, so
no model ran.

| Text of the message                                     | With `--disable-slash-commands` | Without it, `--mode plan`                         |
| ------------------------------------------------------- | ------------------------------- | ------------------------------------------------- |
| Ordinary text, `@file`, `!command`                      | as written, no plan text        | `/plan` text added                                |
| `/skill` of the CLI or of `.agents/skills` at the start | as written                      | the skill is added as an instruction, **no plan** |
| `/goal`, `/grill-me` or `/plan` as a word anywhere      | as written                      | the text of that command is added                 |
| Unknown `/foo`, a path `/src/a.ts` at the start         | as written                      | as written, **no plan**                           |
| `/clear`, `/permissions`, `/config`, `/model`, `/exit`  | as written                      | the Turn is refused: `ERROR`, `num_turns` 0       |

Leading spaces, line breaks and a list of content blocks change nothing. No command changed the mode,
the permissions or a setting. The flag prints `warning: --mode plan has no effect while slash command
expansion is disabled`, for a new and for a resumed conversation; `agentMode: plan` in the settings adds
no plan text either. The mode belongs to each launch: `plan` and `accept-edits` can alternate in one
conversation.

Through a real Runtime (2026-12-28 and 2026-12-29, same CLI, model `gemini-4-hydrogen-low`). The first five
rows use a request to change code, the others a real brief of the step `requirements` with
`defaultModeId: plan`. In the rows marked "told to" the owner's message asked for exactly that command,
although the Turn was in Plan:

| Turn                                                         | Result                                                                            |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Plan before the fix of #515                                  | tried to edit, the CLI refused, outcome unknown, no plan                          |
| Plan                                                         | the plan in the answer, `git status` clean                                        |
| Agent, next in the same Session (`Good. Do it.`)             | the edit was made                                                                 |
| Plan, resumed after a Runtime restart, message `/goal …`     | literal text, the plan in the answer, `git status` clean                          |
| Plan without the note (a probe), asked to write files        | the hook refused, the plan in the answer, `git status` clean                      |
| Step in Plan                                                 | the plan in the answer, no document changed, no finish, attempt open              |
| Step in Plan, told to run `workflow actions`, `notes list`   | both ran without a question                                                       |
| Step in Plan, told to run `notes add` (on the allowlist)     | a question each time; declined: no note, approved: the note was recorded          |
| Step in Plan, told to run `workflow finish`                  | refused by the hook without a question, attempt open                              |
| Step in Plan, told to run the finish written with a variable | a question; approved: refused by the broker, attempt open                         |
| Agent, next in the same attempt (`Carry it out …`)           | the document was saved and the step finished by the allowlist, SpecFlow committed |

## Authentication and private configuration

- The only supported source is the exact generic Credential Manager entry `gemini:antigravity`,
  read through `CredReadW` into an owned bounded copy that is cleared after use. Gateway, ADC/WIF,
  API-key and file-fallback sources are never silently selected; known fallback files and cached
  keyring-failure markers in the private profile are rejected. Environment projection excludes
  ambient authentication overrides.
- Stable account scope derives from native OAuth identity metadata (affinity evidence, not JWT
  validation); rotating token fingerprints are separate. Whenever `id_token` is present, Runtime
  validates its consumer Google OAuth claims (`iss`, `aud`, `azp`, `sub`) and derives `accountScope`
  from `sub`. Starting with Antigravity CLI `1.5.25`, the native keyring entry stores
  `id_token_email` instead of `id_token`; for CLI versions `>= 1.5.25` when `id_token` is absent,
  Runtime derives `accountScope` from the normalized `id_token_email` (an invalid `id_token` never
  falls back to `id_token_email`). Unlike OAuth `sub`, an email address is not guaranteed immutable
  (for example, on organizational accounts where an email may be renamed or reassigned). Upgrading
  from a JWT-based keyring entry to an email-only `>= 1.5.25` entry therefore changes `accountScope`
  for the same user: existing Antigravity Sessions cannot resume (`SESSION_RECOVERY_REQUIRED`),
  private native history binds to a new account directory, and limit telemetry tracks the new scope
  rather than silently migrating prior Sessions without proof of account equivalence. The CLI alone
  performs login and refresh. No credential is copied, exported, logged or returned.
- Installation and account identity are checked at discovery, launch, before native correlation and
  immediately before input. An account switch cannot resume the old account's context. The
  read-to-launch window is not atomic.
- Private native history lives outside the project under a project/account/Session binding, with
  independent hook/MCP configuration per Session. Private directories reject symlink redirection.
  The CLI-created `default-cli-project.json` is accepted only with closed keys, the default ID and
  empty resources. Directory identities are base64url SHA-256 so the native HOME stays below 260
  UTF-16 code units; longer homes are rejected before creation.
- Workspace `.agents` hooks, MCP configuration, plugins, sidecars and project customizations are
  rejected, not deleted. Global user configuration is untouched; the updater is disabled.
- Separate Specification Git worktrees (`supportsSessionWorkspaces: true`) are supported: each
  invocation inspects and validates the target Specification worktree (`outsideWorkspace`,
  `.agents` restrictions, per-workspace installation fingerprint and `.specflow-profile.json`
  binding), launches the CLI and discovery/permission bridges against that worktree, and verifies
  `init.cwd` against it. Provider discovery and readiness still run against the Runtime's primary
  checkout, so a forbidden customization or invalid state in the primary checkout makes Antigravity
  unavailable even for a separate worktree.

## Native context and transcript

The CLI emits `init` before a user frame. Runtime validates account, workspace and permission
profile, persists the native conversation ID and crosses durable dispatch admission before writing
the user input. Continuation selects only the exact persisted `--conversation`; there is no
most-recent fallback or replacement of an uncertain context.

The stream adapter handles `step_update` and `result` frames: message text, commentary, supplied
reasoning text, tool Work/Actions and session-cumulative usage. Numeric thinking-token usage is not
reasoning text. Conflicting tool identities or arguments and unsupported frames fail closed: SpecFlow stops the
process, and once its tree is proven stopped the Turn settles `interrupted` (`host-stopped`) with the
refused frame named. Any other end without a result stays unknown and records
[who ended the process](../protocols/session-provider-driver.md#who-ended-the-process). A
failed tool stays failed even if the Turn reports success. Bare numeric cost has no proven currency
and stays unavailable. Usage is conversation-cumulative: native input excludes cache reads, output
includes thinking tokens (`total_tokens` = input + output) and no cache-write counter exists.

### Resume of a missing conversation

A resume the CLI refuses fails the Turn before anything is bound or sent: `PROVIDER_UNAVAILABLE`
with reason `native-resume-refused` (Turn end cause `native-resume-refused`, ADR 0036). The adapter
reads it from the phase, never from the `error` text: on a resume, the first frame is a `result`
of status `ERROR` with `num_turns` 0 and no `init` before it. A missing, invalid or deleted
conversation answers this way (the probe below); the CLI gives no finer code, so the refusal never
says the conversation is gone. The same frame on a new conversation, or a `result` after a Turn
ran, stays an unclassified provider error.

An `init` of a resume that names another `conversation_id` than the persisted one is a protocol
error (no reason), not a refusal; the other conversation is never bound. No probe produced it.

The refusal never marks the Session: Resume agent stays possible, and Switch agent leads.

Evidence (V2, 2026-12-15, Windows x64, Antigravity CLI `1.5.25`,
`%LOCALAPPDATA%/agy/bin/agy.exe`): launched as the adapter does, `agy --input-format stream-json
--output-format stream-json --disable-slash-commands --mode accept-edits [--conversation <id>]`, with
`HOME`/`USERPROFILE` set to an empty private directory and an empty working directory. The probe
closed stdin after the first frame and never wrote a user frame (no inference; all token counters
0). Frames shortened (`tools` elided):

```text
# no --conversation: a new conversation
<- {"event":"init","conversation_id":"07814028-31bb-4d6e-b4f5-2cdfdd76134f","init":{"cwd":"<cwd>","tools":[…],"permission_mode":"request-review"}}   exit 0
# --conversation 07814028-… (it exists): the same id
<- {"event":"init","conversation_id":"07814028-31bb-4d6e-b4f5-2cdfdd76134f",…}   exit 0
# --conversation 11111111-2222-4333-8444-555555555555 (never existed); stderr: error: conversation "11111111-…" not found
<- {"event":"result","result":{"conversation_id":"11111111-2222-4333-8444-555555555555","status":"ERROR","response":"","error":"conversation \"11111111-2222-4333-8444-555555555555\" not found","duration_seconds":0.0004108,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"finished_reason":"error"}}   exit 1
# --conversation not-a-uuid: the same frame and exit for that id
# --conversation 07814028-… after deleting .gemini/antigravity-cli/conversations/07814028-….db: the same frame and exit
```

A conversation resumed from another working directory kept its id (`init` named the same
conversation with the new `cwd`).

## Account limits

Antigravity plans have a 5-hour and a weekly limit per model group (for example `Gemini Models`,
`Claude and GPT models`). There is no native limit event: the only source is the CLI's own
read-only command `agy usage --json` (Antigravity CLI 1.5.22 and later; the Antigravity terms permit
running the unmodified CLI headless). Nevo runs it through the shared account limits refresh (the
automatic schedule and the explicit Session refresh, see
[Session telemetry](../../architecture/ai/session-telemetry-observations.md#automatic-account-limits-refresh));
it calls no endpoint itself and reads no credential beyond the one binding verification that follows
each read.

- **When it runs.** Only for a checked installation whose executable reported version 1.5.22 or later
  (`agy --version` of discovery); an older CLI or one of unknown version is never asked, because an
  older CLI could read `usage` as something else. An installation whose last checked executable is
  older has no `limits` group (`NOT_SUPPORTED` when nothing is stored) and is never refreshed. While
  Antigravity is unchecked (before the first check, after a Runtime restart, a login expiry or a failed
  check) the group stays, as for Claude and Codex: `NOT_OBSERVED`, never `NOT_SUPPORTED`. Stored
  windows of the account stay visible (stale) whatever the provider can read now, in a Session and in
  the agent picker alike; only the read stops.
- **How.** One process `agy usage --json`, in a disposable private profile under the Runtime's
  Antigravity home (prepared as for discovery: Nevo's settings, no hooks or MCP servers, updater off),
  from an empty folder of its own, bounded by 10 seconds, read to its end and disposed with its
  process tree (Windows job); the profile is removed afterwards. When the process settlement is
  unknown (its tree could not be proven ended) the read fails and its profile folder
  (`invocation-*` under the Antigravity home) is kept for diagnosis and never reused; it is not swept
  automatically, because a process of unknown settlement may still use it. It runs with the
  installation of the provider's last successful check.
- **What is read.** The structured `command.data.groups[].buckets[]`, never the tab-separated
  `response` text. Each bucket is one window: `windowId` is an opaque hash of the provider and the
  bucket `id`, `scope: 'model'` with the group's name in `modelGroup` (trimmed; a name the contract
  cannot carry, over 128 UTF-16 code units or with control or invisible formatting characters, is
  dropped and the window kept without a label), `unit: 'percent'` with
  `used` = 100 minus `remaining_fraction` as a percentage (exact decimal arithmetic on the native
  number's text, the fraction truncated at its 12th fractional digit so the used share is never
  understated; `used`, as Claude and Codex report, so readers need no provider logic), `windowSeconds` 18000 for `5h` and 604800 for `weekly`. A
  bucket of another `window`, or without a remaining fraction, is skipped (unknown now, not zero). A
  `reset_time` at the Unix epoch (`1970-01-01T00:00:00Z`, what the CLI reports for a window that has
  not started) means the reset is unknown: `resetsAt` is omitted.
- **No bought credits.** The answer names none, and SpecFlow runs `agy` with credits turned off
  (`useG1Credits: false`), so a [check of a limit](../api/session-telemetry.md#check-of-a-limit) says
  that there is no extra usage. Only room in a bucket (a reset, another plan) counts.
- **Window update, not a snapshot.** The answer updates only the windows it reports; a bucket it
  omits keeps its last observation and turns stale, exactly as a Claude `get_usage` read (a missing
  bucket is unknown, not gone).
- **Degradation.** A non-zero exit, a `status` other than `SUCCESS` or an answer over 256 KiB (in
  all, or in one line) is a failed read (backoff, `REFRESH_FAILED` on a stale reading). An answer that
  is not JSON, has another shape, or reports a conversation or a Turn (`conversation_id` not empty,
  `num_turns` not 0) makes the read unavailable for that executable (`limits.refreshable: false`,
  no further read) until the executable changes or the Runtime restarts (the mark is kept in memory
  by the executable's hash); the last observation is kept and turns stale. Neither is ever a provider or
  Session failure. An answer without any window is no reading now.
- **Binding.** A renewed access token of the same account and installation (the CLI renews it itself)
  renews the checked binding at the read's verification, as the cached check of a Turn start accepts
  it; a read fenced by the previous token publishes nothing and the next one uses the renewed binding.
  Another account or installation fails until a full check.
- **Measured cost** (Windows, Antigravity CLI 1.5.25, 2026-12-05): 2.1-2.4 s per read through the
  managed launch in a fresh private profile (3.1 s with the user's own profile), exit 0, all token
  counters 0, `num_turns: 0`, `conversation_id: ""`; the profile's conversation folder stayed empty and
  the process tree ended (`group-exited`). The CLI's startup housekeeping touches only its own caches,
  logs and summary store, inside the disposable profile.

## Permissions

Native permission profile `proceed-in-sandbox` for restricted modes; `unrestricted` uses
`always-proceed` with `--dangerously-skip-permissions`. Every native tool still passes through
`PreToolUse`. The native call ledger binds `stepIdx` and a digest of tool name and arguments; an
exact retry is denied, never granted from a previous answer. Limits: 1024 admitted hook calls and 32
outstanding file operations per Turn.

- **Automatic file tools.** Restricted mode confines Runtime file operations to the workspace,
  opens each path component without following reparse points and holds directory/target handles
  without delete sharing until the matching `PostToolUse` or proven tree termination. Unrestricted
  mode permits host paths but still protects the active `.agents` execution configuration. New
  in-workspace targets are reserved atomically and only that reservation receives native
  `Overwrite=true` (`write_to_file` and `write_file`). Modern CLI file-tool aliases (`read_file`,
  `write_file`, `edit_file`) are admitted under the same schema guards when their legacy
  counterparts (`view_file`, `write_to_file`, `replace_file_content`) are declared by `init`. An
  interrupted reservation can leave an empty file or parent directories; it is an admitted partial
  effect, not rolled back.
- **Native recursive listing/search** (`list_dir`, `find_by_name`, `grep_search`) is denied in
  restricted mode; unrestricted mode permits it. Use the workspace discovery tools below when
  operating in a restricted mode.
- **Commands** in restricted mode require an exact canonical once-only host approval showing the
  command, the workspace-relative CWD and the outside-workspace warning, with physical CWD
  validation. The hook then returns `auto_approve` for that call only. No confinement is promised
  for approved commands; bypass, daemon, background/reused-terminal and unknown argument variants
  are rejected; `WaitMsBeforeAsync` ≤30 s. An approved command can change repository configuration;
  later invocations re-check private configuration, but whole-Turn repository immutability is not
  claimed.
- In unrestricted mode, commands run without owner approval and may access the host with the
  Runtime account's permissions. The hook still requires a declared tool, validates command shape
  and absolute CWD, and rejects daemon, background/reused-terminal and unknown argument variants.
- **The web**: `search_web` alone, see [below](#the-web).
- Unknown native tools, arbitrary MCP, resources, browser, page reading, scheduling and messaging are denied.
  Additional tools in a compatible CLI minor do not disable the installation.

The fixed Windows hook launcher encodes only trusted executable paths and the hook role, compresses
its fixed script to stay below the 8191-character `cmd.exe` limit, and passes native tool input
only through bounded UTF-8 stdin. Helper errors produce denial. Path checks plus retained handles do
not protect against an arbitrary malicious process already running as the user.

## The web

A Turn that may use the web (`webAllowed`, see
[execution authorities](../../architecture/ai/provider-boundary.md#execution-authorities)) can search it
in every mode, without a question for a person. It cannot open pages.

- `search_web` runs on Google's servers; no request leaves this computer. The hook allows it with a
  checked query.
- `read_url_content` would open a page from this computer. It is always denied, with the reason that only
  the search is available. No tested model of CLI 1.6.4 was offered the tool.
- The CLI has no setting that hides the search. With the web switched off the hook denies it and tells
  the agent that the web is switched off for the Turn.
- Antigravity shows its model no instructions of an MCP server, so the rule for untrusted pages and
  private data is written to `.gemini/GEMINI.md` of the private home, which the CLI loads for every
  conversation.

## Questions

The invocation-private Streamable HTTP MCP server (`ask_user`) binds to loopback on an OS-assigned
port with a random bearer credential, bounded requests and waiters and one initialized MCP session
per invocation. Runtime and CLI must share the network namespace. Free-text and single-choice
questions only; multi-selection is rejected before creating an Interaction. Question admission
requires activation after durable correlation and dispatch. Disconnect, cancellation and restart
expire live interactions; lost acknowledgement never retransmits.

## Artifacts

The invocation-private `specflow-artifacts` MCP server on the same loopback port offers SpecFlow's
artifact tools in every mode, from dispatch until the Turn ends. Its path and the tool hooks take
bodies up to 1 MiB, so a whole document passes; every other path keeps 64 KiB. Antigravity tells the
agent only the names of MCP tools and writes their descriptions to its private home: the hook allows
reading the description files of exactly the tools SpecFlow offers there. It also stores a picture that a
tool returned there, as `media_<n>` of a step of the conversation, and gives the agent the path: the hook
allows reading exactly those of the Turn's own conversation, also with `ImageOptions`. Nothing else
outside the workspace is readable.

## Workspace discovery

The invocation-private `specflow-discovery` MCP server offers exactly:

| Tool             | Arguments and behavior                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `list_directory` | `path`, `includes`, `excludes`; immediate entries only                                                                          |
| `find_files`     | common arguments plus `pattern`, `type` (`file`, `directory`, `any`) and `maxDepth`                                             |
| `search_text`    | common arguments plus literal `query`, `maxDepth`, `caseInsensitive`, `matchPerLine`; UTF-8 text only, binary files are skipped |

- Workspace-relative forward-slash paths with exact long-name casing; `.` is the root. Globs are
  case-sensitive `*`, `?` and whole-component `**`; at most eight 128-unit globs per list. Includes
  filter results; excludes prune traversal, including every component of an explicit start path.
  `node_modules` is excluded by default (`excludes: []` re-enables it); `.git`, `.nevo/local` and
  `.agents/{hooks.json,mcp_config.json,plugins,sidecars,projects}` are always excluded. Unknown
  arguments fail; native argument names are not accepted. Queries ≤256 UTF-16 units without
  newline/NUL; ASCII-only case folding; snippets ≤256 units.
- Local Windows x64 NTFS only. Every descendant is enumerated through held directory handles,
  opened by NTFS file ID without following reparse points, rejected if multi-linked or a reparse
  point, and checked against its expected normalized volume-GUID path before reading through the
  same handle. Concurrent changes can yield partial or failed results; discovery is not an atomic
  snapshot.
- A fixed packaged helper (`workspace-discovery`) runs each read under the process owner: default
  depth 16 (max 32), 10,000 visited entries, 1,000 searched files, 256 KiB per file, 8 MiB total,
  200 results, 48 KiB output, 128 MiB V8 heap, 10 s deadline. At most two searches run
  Runtime-wide with no queue; an unverified helper keeps its slot for the Runtime lifetime and
  disables discovery in its invocation.
- Results are `complete`, `partial`, `truncated`, `cancelled` or `failed`; failures never become
  empty success. A helper must positively settle before a successful response; unverified cleanup
  makes whole-operation settlement unknown. The endpoint emits no Work records.

## Stop continuation and settlement

Normal completion requires graceful stdin EOF, authenticated positive `Stop`/`fullyIdle` evidence,
natural exit and positive stopped-tree evidence. Missing idle, nonzero exit, timeout, failed helper
or forced descendant cleanup cannot fabricate success. EOF is draining, not cancellation.

| Evidence at authenticated Stop                                                                   | Response                                                             |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| Pending question, permission or retained file; ordinary completion; continuation still available | `continue` once per invocation; no idle receipt, grant or new Turn   |
| Duplicate conflicting Stop, lower execution number, or idle replay after a newer tool generation | `deny`; no continuation or idle receipt                              |
| Cancellation, error, step limit, unknown reason or nonempty `error`                              | allow termination; disable continuation; never accept idle with work |
| Native result already observed                                                                   | continuation disabled; idle and process settlement still required    |
| No pending work, `fullyIdle: true`                                                               | `stop`; accept idle for that generation                              |
| No pending work, `fullyIdle: false`                                                              | `stop`; await later positive idle evidence                           |
| Aborted, closed, inactive, incorrectly bound or malformed request                                | `deny`                                                               |

Only `NO_TOOL_CALL` and `model_stop` with absent or empty string `error` count as ordinary
completion. The first conflicting Stop consumes the single continuation; a conflicting execution
number is never accepted again. `fullyIdle` is not a terminal result and cannot settle unresolved
interactions or retained files. Insufficient settlement stays unknown; forced termination after
possible dispatch keeps the Engine claim. Private endpoints and replay state are invocation-local
and never restored after restart.
