---
id: reference.providers.codex
type: reference
title: Codex Session provider
status: current
scope: specflow
areas: [ai, runtime, security, configuration]
tags: [codex, providers, sessions]
read_when:
  - enabling or reviewing the Codex Session adapter
  - checking why a Codex installation, login or mode is unavailable
  - changing Codex sandbox, approvals, credentials or settlement
summary: >
  Codex app-server adapter enablement, supported login, native modes and sandbox,
  private home and credential snapshots, native thread dispatch, approvals, settlement
  and durable limits.
related:
  - reference.providers.compatibility
  - reference.protocols.session-provider-driver
  - reference.api.sessions
  - architecture.ai.provider-boundary
  - architecture.ai.provider-process-ownership
---

# Codex Session provider

Code: `features/sessions/providers/codex/`. The adapter drives the installed `codex.exe app-server`
JSON-RPC protocol through the shared coordinator and process owner. No version allowlist or
downloaded adapter code is involved; builds are classified by
[provider compatibility](compatibility.md).

## Enablement

```yaml
# .nevo/config.yaml (committed): the project allows Codex
sessions:
  enabled: true
  providers:
    codex:
      enabled: true
```

```yaml
# .nevo/local/config.yaml (this workstation; optional)
sessions:
  providers:
    codex:
      # enabled by default once allowed; `enabled: false` turns it off on this machine
      # optional absolute native executable; default: discovered on PATH, then in the Codex
      # desktop app (%LOCALAPPDATA%/OpenAI/Codex/bin/*/codex.exe) and the npm global package
      executable: C:/path/to/codex.exe
```

How the executable is found, verified and reported is in
[executable discovery](executable-discovery.md); a configured `executable` is never replaced.
Windows x64 only; other platforms are unavailable through this adapter. Machine-managed
configuration (`%PROGRAMDATA%/OpenAI/Codex/{requirements,config,managed_config}.toml`) must be
absent.

## Modes, models and effort

| Mode ID        | Native mode | Effect authority  | Native sandbox / approval       |
| -------------- | ----------- | ----------------- | ------------------------------- |
| `default`      | `default`   | `workspace-write` | `workspaceWrite` / `on-request` |
| `unrestricted` | `default`   | `unrestricted`    | `dangerFullAccess` / `never`    |
| `plan`         | `plan`      | `read-only`       | `read-only` / `never`           |

`default` (Agent) is the writable default; it never silently becomes Plan when unavailable. Models
and per-model efforts come from current native discovery; an effort outside the model's list is
rejected before dispatch.

`unrestricted` is an explicit local-host profile. It disables Codex's sandbox and approval prompts,
so the process can access host files and run commands with the Runtime account's permissions. It
still requires the Runtime's managed write admission and verified workspace.

Each mode is admitted only after an unpaid fixed-program probe in a separate owned scratch workspace,
a folder of its own in the temporary root of the Runtime's Session store, like every other temporary
folder of a provider process. It is not in the private native home: that path contains two hashes, and
Windows cannot create a temporary folder below a path so long. The read-only control must fail to write inside its workspace, and the writer
must write inside it and fail to write to an owned sibling outside both implicit and explicit write
roots. A setup failure, missing program execution or successful forbidden write refuses the mode.
Discovery never submits inference or edits user files.

## Launch profile

- Private native home outside the project (physical-path and Windows short-name containment
  checked), projected environment, strict config, disabled hooks, plugins, network of commands,
  extensions, bundled skills and JavaScript code mode, and the unelevated Windows sandbox. The
  native tool-host backend stays enabled because built-in patch tools require it. The path of the
  user's home can have about 70 characters before Codex itself fails in this folder (checked with
  `codex-cli 0.167.0-alpha.3.2`: 70 works, 80 does not).
- Only the process of a Turn has an MCP server: SpecFlow's artifact tools, on a private loopback
  port with a random bearer credential in its environment. The app-server calls them outside the
  command sandbox, so they work in Plan and without network. Codex is configured not to ask before
  these calls; if it asks all the same, the Runtime allows exactly them. A Turn does not start when
  Codex reports another server or tool. Discovery and limit reads run with no server.
- User config, hooks and installed skills are not copied; the native materialized `.system` skill
  cache is permitted only as a physical cache.
- A project's own `.codex` folder has no effect on the configuration: the workspace is an untrusted
  project. Codex reports such a folder with one `configWarning` after `initialize` (`summary`,
  `details: null`, no `path` or `range`; `codex-cli 0.167.0-alpha.3.2`), which every process accepts.
  Initialization then reads the configuration layers (`config/read`) and refuses the process unless
  every project layer is disabled. A `configWarning` with details or a place in a file is refused.
- Initialization must report the expected private home. Effective thread and Turn settings must
  preserve the selected workspace, sandbox, approval reviewer, native mode and model.
- Separate Specification Git worktrees (`supportsSessionWorkspaces: true`) are supported: each
  invocation inspects and validates the target Specification worktree (`outsideProject`,
  per-workspace `preflight` and installation fingerprint), launches `codex app-server` with that
  worktree as `cwd` and untrusted project entry, and verifies `thread/start`, `thread/resume`,
  `writableRoots` and patch targets against it. Provider discovery and readiness still run against
  the Runtime's primary checkout, so an invalid installation or configuration state in the primary
  checkout makes Codex unavailable even for a separate worktree.

## The web

A Turn that may use the web (`webAllowed`, see
[execution authorities](../../architecture/ai/provider-boundary.md#execution-authorities)) runs with
`web_search="live"` in every mode, any other process and a Turn without the web with
`web_search="disabled"`, which takes the tool away.

- The one native tool searches and opens pages. Both run on OpenAI's servers, so no request leaves this
  computer and none can reach a service of this computer or its network. The Runtime sees a call only
  when Codex reports it and does not judge its address.
- The sandbox and the network of commands do not change.
- Codex shows its model no instructions of an MCP server, so the rule for untrusted pages and private
  data goes into `developerInstructions`. A new thread has it from its start. A thread that began before
  SpecFlow sent the rule gets the web on resume without it: Codex keeps the instructions the thread
  started with.
- Codex reports a search and an opened page as the same `webSearch` item. The conversation shows both as
  use of the web, with the query or the address of the page.

## Authentication

- Supported login: the installed CLI's ChatGPT file login. API-key and machine-managed
  authentication are unavailable.
- **Only the original CLI owns refresh authority.** The private home receives current access/ID
  tokens and an empty refresh token; an inspection replaces a private snapshot that differs. Inspections
  at the same moment write one after the other, because Windows refuses two replacements of one file at
  once. The adapter never rotates or writes back the source login.
- Access-token expiry, when present, is checked before launch with a one-minute margin; this is an
  availability hint, not local JWT authentication.
- Context scope binds the selected account/workspace and the stable ChatGPT user identity; token
  rotation does not create a new scope, a user switch does.
- A native authentication failure rejects only the fingerprint used by that operation (up to 64
  rejected logins remembered); a renewed external credential must pass discovery. Idle Sessions show
  `authenticationRequired`; recheck refreshes discovery only and never replays a message.
- There is no in-flight renewal: if the external CLI has not renewed the login, availability or the
  native Turn fails honestly.

## Native context and dispatch

Codex assigns the persistent thread ID (`nativeContextMode: provider-assigned`). Runtime stores that
exact correlation before the durable dispatch barrier and the first user input; continuation uses
that ID with no fallback to a new thread.

### Resume of a missing thread

A failed `thread/resume` fails the Turn before dispatch; no new thread is started. The adapter
classifies it by the phase, never by the error text (ADR 0036): a JSON-RPC error `-32600` answered
by the `thread/resume` request itself, or a resumed thread whose id is not the one asked for, is a
refused resume (`PROVIDER_UNAVAILABLE` with reason `native-resume-refused`, Turn end cause
`native-resume-refused`). Any other failure stays a provider error (`PROVIDER_UNAVAILABLE`, cause
`provider-error`). The refusal never says the thread is gone, and it never marks the Session.
`CodexRpcError` keeps only the JSON-RPC error's `code`, never its `message` or `data`.

Evidence (V1, 2026-12-15, Windows x64, `codex-cli 0.167.0-alpha.3.2`, the Codex desktop app's
bundled `%LOCALAPPDATA%/OpenAI/Codex/bin/<build>/codex.exe`, the one discovery picks):

- `codex app-server generate-json-schema --experimental --out <dir>`: `JSONRPCErrorError` is
  `{code: integer, message: string, data?: any}`; no error code, `data` shape or `CodexErrorInfo`
  value names a missing thread or rollout (`CodexErrorInfo` lists `contextWindowExceeded`,
  `usageLimitExceeded`, `modelNotFound`, `threadRollbackFailed`, `badRequest`, `other` and similar).
- `CODEX_HOME=<empty private dir> codex.exe app-server` (stdio), `initialize` with
  `capabilities.experimentalApi: true`, then `thread/resume` (no login, no inference):

  ```text
  -> {"id":2,"method":"thread/resume","params":{"threadId":"019b2f4e-1234-7abc-8def-0123456789ab","excludeTurns":true}}
  <- {"error":{"code":-32600,"message":"no rollout found for thread id 019b2f4e-1234-7abc-8def-0123456789ab"},"id":2}
  -> {"id":3,"method":"thread/resume","params":{"threadId":"not-a-uuid","excludeTurns":true}}
  <- {"error":{"code":-32600,"message":"invalid session id: invalid character: expected an optional prefix of `urn:uuid:` followed by [0-9a-fA-F-], found `n` at 1"},"id":3}
  ```

- A thread the same home knows but whose rollout does not exist (started with `thread/start`
  `ephemeral: false` and no Turn, so no rollout was written, then resumed from a new process) answers
  the same: `{"error":{"code":-32600,"message":"no rollout found for thread id <id>"}}`. Copying and
  deleting a real rollout was not probed (it would copy a user's conversation).
- `-32600` is JSON-RPC's generic invalid request, shared with every other refused request; only the
  English `message` says why, and there is no `data`. Answered by `thread/resume` itself it is a
  refused resume; nothing in it proves a lost conversation, so no sticky Session mark exists.

## Transcript

Completed native items supply authoritative text, patches and command results; deltas are not
appended again. Provider-exposed reasoning summary/content is reasoning; numeric reasoning usage is
a separate cumulative metric.

Codex can complete a Turn while an item is still open. The Turn keeps Codex's outcome, and each item
type has its rule:

| Open item                                                | Shown as                                                                       |
| -------------------------------------------------------- | ------------------------------------------------------------------------------ |
| command, web search                                      | interrupted                                                                    |
| file change, MCP tool call                               | interrupted, with a warning that SpecFlow does not know whether it took effect |
| agent message                                            | a warning that the message is missing                                          |
| user message, reasoning, plan, context compaction, sleep | nothing                                                                        |

A command may stay open because the agent's last call only polled it
(`item/commandExecution/terminalInteraction`; observed with 0.167.0-alpha.3.2). SpecFlow stops it with
the process. A completed Turn alone never finishes an agent attempt; only a proposal the agent
submitted does ([ADR 0026](../../architecture/decisions/0026-agent-step-execution.md), D12). With Git
on, that proposal is checked against the changed files again after the process has stopped, so a file
an open change left behind and the proposal does not list refuses it.

Output for a finished item is ignored. Output for an item that never started is handled as unknown
output. Output of another type than the open item ends the Turn.

### Unknown output

A notification or an item type the adapter does not know is ignored and never tracked as an open
item. The Runtime logs each name once per Turn, never the content. The conversation also shows a
warning with the name, once per Turn, when the message may bear on the result: an unknown item type
(except `imageView` and `functionCallOutput`, which are only logged),
a method name about an error, approval, permission, request or tool, an `error` in the message, or a
failed status. At most 64 names are logged and 16 warnings are shown; one more log line and one more
warning say that there was more. This needs no configuration;
`ignoreUnknownFrames` has no effect for Codex. These stay strict and end the Turn: a server request
the adapter cannot answer, a message of another thread or Turn, a malformed message of a known kind,
a malformed terminal result, and the size and capacity bounds.

## Approvals and questions

- A command outside the sandbox is approved only when it is made of the Turn's allowlisted product
  commands ([below](#product-commands-outside-the-sandbox)). Every other one is declined, without a
  question to the owner: the native approval lifts the sandbox and does not prove that the effect stays
  in the workspace. Approved host execution for Codex would need a separate protocol contract.
- Patch permission can approve one fully observed bounded patch within the project. Session grants
  and persistent policy amendments are never forwarded; unsupported requests are refused.
- A blocking `item/tool/requestUserInput` maps to one interaction with 1–4 ordered questions.
  Each accepts at most one option, with text allowed when the question has no options or sets
  `isOther`. The adapter rejects secret questions. All answers are admitted together, then sent
  as one native reply keyed by native question ID. Withdrawal expires the entire interaction,
  including an admitted reply awaiting delivery.

### Product commands outside the sandbox

A command in the sandbox cannot reach SpecFlow: connecting to the
[agent broker](../../architecture/runtime/agent-step-execution.md)'s named pipe is refused with `EPERM`,
and so is starting `git`, which the reading commands do. In a Turn with an allowlist in
`workspace-write` the agent therefore runs `nevo-specflow` with `sandbox_permissions:
"require_escalated"`. Codex does not do that by itself; the Turn's `additionalContext` tells the agent, in
every such Turn, because the mode can change during a Session. SpecFlow answers `accept`, for that one
call, when all of this holds:

- The request names the shell, and it is PowerShell. Codex writes the whole argument vector into
  `command`: `"C:\\Windows\\…\\powershell.exe" -NoProfile -Command '<script>'`. The agent can choose
  another shell per call (`shell`), so each request is read for itself. `cmd.exe` and `bash` are declined.
- The shell's folder is an entry of the Turn's `PATH`, which has no entry inside the workspace.
- It runs without a profile, which could change `PATH` after the check. `allow_login_shell=false` makes
  Codex start every shell of this mode that way, so commands of the agent get no profile either.
- It runs in the root of the worktree: the request's `cwd`, which must be there, and the folder of a
  leading `cd` are that root by their real paths. A folder inside the worktree is declined. An agent can make
  a repository there whose Git configuration names a program, and the approved command would start it
  outside the sandbox. The root's `.git` must be the one from before the Turn: Codex refuses to write into
  it, but lets a command rename it and put another there. The check runs at the approval, so a process the
  agent left running could still replace it before Git starts.
- `<script>` passes the [shared judgement](../../architecture/runtime/agent-step-execution.md) for
  PowerShell, its files lie inside the worktree, and `nevo-specflow` is the installed one, as
  the `.ps1` that PowerShell takes (or an `.exe`; a lone `.cmd` is not trusted). A relative file path
  needs no leading `cd` here: each command is a new shell in the request's `cwd`.
- It is a new command (`kind`) on this computer (`environmentId`), and asks for no additional permission and
  no network.

When `nevo-specflow` or PowerShell cannot be used like this, the step does not start in this mode and
the refusal says why; `nevo-specflow` is judged there for the checkout the Turn will run in. A PowerShell execution policy that forbids scripts is not detected: it stops
every command npm or pnpm installed, `nevo-specflow` included.

Evidence (2026-12-28, Windows 11 x64, `codex-cli 0.167.0-alpha.3.2`, Windows PowerShell 5.1, a real
Turn): Codex took Windows PowerShell where PowerShell 7 was not installed, and `cmd` or `bash` when
the agent named them. A path to another `powershell.exe` in `shell` was replaced by the system's.

## Settlement

Cancellation first requests native interruption with a bounded forced-stop fallback. Only a native
terminal result plus an independently stopped process tree produce a native-result settlement
receipt. A forced stop or ambiguous dispatch stays unknown for a managed writer; requests are never
silently replayed. When SpecFlow refuses Codex's output it stops the process itself; once the tree is
proven stopped the Turn settles `interrupted` (`host-stopped`) with the refused message named. When
Codex's output ends before a result, the outcome stays unknown and the Turn records
[who ended the process](../protocols/session-provider-driver.md#who-ended-the-process). The Job Object owns processes; it is not a filesystem sandbox.

The Runtime log names the reason of such a stop. To find the cause of repeated stops, set
`sessions.providers.codex.logErrorOutput: true` in `.nevo/local/config.yaml` and restart the Runtime:
the log line then also holds the last 8192 characters Codex wrote to its error output. Only known
secrets are removed from that text, so it may hold paths, tool errors or parts of API answers, and it
stays in the log as long as the log is kept. Turn the setting off again afterwards.

A resumed conversation runs in a new Codex process. SpecFlow passes a note as additional context of the
Turn: command sessions of earlier Turns are gone, completed commands remain completed, and the effects of an
unfinished command are to be checked before it is run again.

## Telemetry

Cumulative tokens, latest native context occupancy/capacity and read-only account-limit refresh
(no thread or Turn start or resume), explicit or by the Runtime's
[automatic refresh](../../architecture/ai/session-telemetry-observations.md#automatic-account-limits-refresh);
see [Session telemetry](../api/session-telemetry.md).
During a Turn, native `account/rateLimits/updated` notifications are sparse rolling updates of one
bucket: they update only the windows they report, of the bucket named by `limitId` (the
`rateLimitsByLimitId` key of the read). An update without a `limitId` or with an invalid window
cannot be attributed and is ignored; it never fails the Turn.
The answer of `account/rateLimits/read` also tells whether the account has usage beyond the plan
(`rateLimits.credits`: `hasCredits` or `unlimited`, unless `spendControlReached`). A
[check of the limit](../api/session-telemetry.md#check-of-a-limit) tells it to the owner and it is
never stored; without `credits`, or while `ordinaryUsageAllowed` is true, nothing is said about it. The
answer after a purchase was not observed.
Native input already includes cached input and output includes reasoning (`totalTokens` = input +
output); cache writes are not mapped. Occupancy is the last request's `totalTokens`, never the
thread total.
