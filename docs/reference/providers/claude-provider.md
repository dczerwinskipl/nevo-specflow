---
id: reference.providers.claude
type: reference
title: Claude Session provider
status: current
scope: specflow
areas: [ai, runtime, security, configuration]
tags: [claude, providers, sessions]
read_when:
  - enabling or reviewing the Claude Session adapter
  - checking why a Claude installation, login or mode is unavailable
  - changing Claude tools, permissions, questions or settlement
summary: >
  Claude adapter enablement, supported installation and login, native modes and tools,
  prelaunch policy checks, native context and dispatch, questions and permissions,
  settlement and durable limits.
related:
  - reference.providers.compatibility
  - reference.protocols.session-provider-driver
  - reference.api.sessions
  - architecture.ai.provider-boundary
  - architecture.ai.provider-process-ownership
---

# Claude Session provider

Code: `features/sessions/providers/claude/`. Claude runs through the shared Session coordinator,
SQLite Worker, authorization and HTTP/SSE/history APIs. There is no provider transcript endpoint,
legacy-history import or resume-to-new fallback.

## Enablement

```yaml
# .nevo/config.yaml (committed): the project allows Claude
sessions:
  enabled: true
  providers:
    claude:
      enabled: true
```

```yaml
# .nevo/local/config.yaml (this workstation; optional)
sessions:
  providers:
    claude:
      # enabled by default once allowed; `enabled: false` turns it off on this machine
      # optional absolute native executable; default: discovered on PATH, then the native
      # installer's ~/.local/bin/claude.exe and the npm global package
      executable: C:/Users/example/.local/bin/claude.exe
```

Disabled Claude (not allowed by the project, or turned off on this machine) inspects no login and
launches no process. An unsupported installation leaves the
provider unavailable; Runtime and other providers stay usable. Ordinary snapshots launch no
subprocess. Discovery and caching follow [provider compatibility](compatibility.md), with this probe
policy:

- **Once at start.** The Runtime starts the first discovery when it starts, in the background; it
  does not wait for it. Only a catalogue read (`GET /api/session-providers`) that comes before that
  discovery ended waits for it.
- **Every later read answers at once** with the last known descriptor, never waiting for a probe.
  At most every 30 s a read starts a background check of the installation (the executable's hash is
  cached by its real path, size and modification time, so an unchanged ~300 MB binary is hashed
  once; the login fingerprint is derived off the event loop). The CLI probes run again, in the
  background, only when that identity changed (a new or updated binary, another login or policy),
  when the last probe is older than 15 minutes, or when the descriptor was invalidated (a Turn's
  launch found the login rejected, the installation changed or the protocol unsupported). A Turn
  whose process was lost or failed is no such evidence: the descriptor keeps its readiness and
  models, and the next read probes again in the background.
- **A native mode whose check failed** is checked again on its own about a minute later, by the next
  read or Turn, and each further failure doubles that time. The check runs in the background within
  15 s: the modes that work stay ready whatever becomes of it, and only a Turn in that mode waits for
  the answer. The Runtime log names the mode and why its check failed, without native output.
- **Check again** (`?recheck=true`, the owner's explicit recheck) probes now and is awaited.
- **A Turn never runs on a stale answer**: validation and launch read the installation again and
  probe again first when its identity differs from the one probed.

## Supported installation and login

- Windows x64 native Claude CLI with the default first-party personal Pro/Max OAuth file login.
- The credential must be an unexpired (one-minute margin) inference-scoped Pro/Max OAuth credential
  with a stable opaque account binding.
- Refused, distinguishing missing from access denied or malformed: the native Windows
  managed-settings file, fragments and MCP file, a symlinked policy root, registry policy roots in
  both hives and views, the remote-policy cache, legacy `.claude/.config.json`, an Anthropic profile
  directory, FD fallback credential files, a stored `primaryApiKey` and the cached Windows Credential
  Manager feature.
- Registry inspection uses fixed .NET read operations in an absolute, hidden, profile-free
  PowerShell process (2 s, 4 KiB output); it never executes policy values.
- Linux/macOS, Team/Enterprise, API keys, profiles/gateways and alternate auth directories are not
  supported.
- Credential contents and native account identity never appear in descriptors or public diagnostics.

Expired or rejected login is `authenticationRequired`: the operator signs in through the CLI and
explicitly rechecks availability. Recheck never sends or replays a Turn. A rejection fences only the
credential fingerprint used by that operation; up to 64 rejected logins are remembered while the
currently verified login is protected.

## Modes, models and effort

| Mode ID             | Native mode         | Effect authority  | Tools                                                |
| ------------------- | ------------------- | ----------------- | ---------------------------------------------------- |
| `acceptEdits`       | `acceptEdits`       | `workspace-write` | Read, Glob, Grep, AskUserQuestion, Edit, Write, Bash |
| `auto`              | `auto`              | `workspace-write` | as above                                             |
| `manual`            | `default`           | `workspace-write` | as above                                             |
| `dontAsk`           | `dontAsk`           | `workspace-write` | as above (what would ask is refused)                 |
| `bypassPermissions` | `bypassPermissions` | `unrestricted`    | Read, Glob, Grep, AskUserQuestion, Edit, Write, Bash |
| `plan`              | `plan`              | `read-only`       | Read, Glob, Grep, AskUserQuestion                    |

`acceptEdits` is the default writable mode when managed execution is available: a writable Turn
without a native mode runs in it. Agent step execution creates its fresh Session in `auto` when the
catalogue lists `auto` ready and authorized for the chosen model (`providerModes[].modelIds`), and
in `acceptEdits` otherwise; the agent option names it as `workMode`. `bypassPermissions` is opt-in
and gives Claude host file and command access without permission prompts; the Runtime still requires
Engine admission. Claude is launched with a PATH
from which the Runtime drops empty and relative entries (the user's PATH is not changed), so the
host-side approval of allowlisted product CLI calls is judged on that PATH. That approval fails
closed (ADR 0026, D20): it is bound to the identity of the file a bare `nevo-specflow` resolves to
at Turn start (canonical real path, size, modification time, sha256), re-verified at each decision,
and withheld when the executable is missing, unreadable or inside the workspace, or when trust
information is missing. **The native mode decides each Bash call** (ADR 0026 D20, owner decision
2026-11-26, superseding "Bash always asks"): SpecFlow adds no Bash rule, so `auto` runs Claude's
classifier (it reports a slow check as `system/permission_check_status`), `manual` and `acceptEdits`
run Claude's read-only commands and ask about the rest, and only what Claude itself asks reaches
the host. Measured with 2.1.312 and these arguments, twelve typical commands asked 0 times in
`auto`, 4 in `acceptEdits`, 5 in `manual` (12 in `auto` with the former `ask: [Bash]`). Of
those requests the host approves a command made only of allowlisted
`nevo-specflow` calls (joined by `&&`, `;`, `|` or new lines, optionally after `cd <absolute path
of the worktree>`, literal quoted words, output redirections only into `.nevo/local/scratch/` or
`/dev/null`, `--…-file` values and input files inside the worktree, relative paths only after that
absolute `cd`, quoted here-documents); the command is parsed, not pattern-matched, and anything outside that subset goes to
the owner (ADR 0026, D20). The request does not name the folder a command starts in. It is the root of the worktree,
because the Turn's settings carry `CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR=1`: measured with 2.1.355 on
Windows (2026-12-29), a command after `cd sub && …` started in the root again, and without the setting in
`sub`. Edit and Write inside the worktree never reach the host in `acceptEdits`
or `auto`: Claude's own check allows them (dogfood rounds 2 and 3: 0 of 472 owner prompts were file
edits); Claude refuses file tools outside the worktree itself. SpecFlow installs no permission
hook (`disableAllHooks: true`) but the callback for [web pages](#the-web) in `dontAsk`. A Bash command above
7000 bytes is denied with its size, the limit and `--content-file` as the remedy. Each mode is probed and can be unavailable
independently. When native initialization reports `supportsAutoMode` (Claude 2.1.312 and later),
`auto` offers only the models it marks; Claude would run any other model in `default`, so such a
choice is refused before launch (`MODEL_UNSUPPORTED` with `details.reason: mode-model-unsupported`),
and the catalogue lists the models `auto` runs as its `providerModes[].modelIds` so a client offers
no such pair. An older CLI that reports the field for no model keeps every model in `auto`; a silent
fallback to `default` is still refused by the `system/status` frame check. Model IDs, titles and
per-model effort lists come from native initialization, never a static list; an effort outside the
model's list is rejected before dispatch.

## Launch profile

- `--safe-mode` and the explicit tool inventory above in every mode, with the two
  [web tools](#the-web) where the Turn may use the web; `--restricted` is omitted
  only for `bypassPermissions`. All modes use strict MCP configuration with no server but, in a Turn,
  SpecFlow's artifact tools over Claude's own control protocol (a call is answered while the output
  is read on, one answer after another); no setting sources, disabled hooks
  and slash commands, with permission prompts over stdio where the native mode requests them.
- Fixed settings: no Bash rule of SpecFlow's own (the native mode decides; no `Bash(...)` rule is
  ever forwarded, as allow or ask), only an attempt Turn's scoped read-tool `allow` rules, and
  `CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR=1`.
- User frames are `client_composed: true`, suppressing path-mention and slash-command
  interpretation.
- Native `system/init` must report the expected version, cwd, mode, tool inventory and no MCP
  server but the one of the artifact tools.
  A `system/status` frame (also before init) must report the selected mode when it reports one;
  a silent fallback to another mode is refused. A refusal names the failing field and Claude
  version; it becomes the provider's unavailable reason and is appended to the Turn's loss message.
  Built-in plugins are validated by reported origin: each plugin in `system/init` must carry a
  valid identifier `name`, `path: "builtin"`, and `source: "<name>@builtin"`, and loaded built-in
  plugin names are recorded in Runtime logs; any external, user-installed, project-installed,
  inline, synced, or malformed plugin is refused (regardless of name prefix). This check validates
  metadata reported by the admitted Claude executable and is not an independent security attestation
  or OS-level isolation boundary. The telemetry plugin can perform auxiliary network activity; the
  guarantee concerns restricted workspace effects, and native private transcript/cache writes
  needed for continuation are allowed.

## The web

A Turn that may use the web (`webAllowed`, see
[execution authorities](../../architecture/ai/provider-boundary.md#execution-authorities)) also gets
`WebSearch` and `WebFetch`, in every mode and without a question for a person. Without the web neither
is in the tool inventory. An account or model for which Claude does not offer them still runs its Turn.

- **WebSearch** runs on Anthropic's servers and is allowed by a native rule.
- **WebFetch opens the page from this computer**, so the Runtime judges the address of every call before
  it runs. A native `ask` rule brings the call to the host in every mode, `bypassPermissions` included.
  `dontAsk` refuses whatever would ask, so there a `PreToolUse` callback on the control connection
  brings it instead; it covers `WebFetch` alone, and hooks from settings stay disabled.
- **Refused**, with a reason the agent reads: anything but a full `http` or `https` address without a
  user name or password; loopback, private, link-local, shared (`100.64.0.0/10`), unspecified and other
  special-purpose addresses in every notation; IPv6 outside the public range; the networks this computer
  is in; `localhost`, names without a dot, `*.local`, `*.localhost`, `*.internal`, `*.lan` and
  `*.home.arpa`; a name of which any address is one of these, or that does not resolve in 5 seconds; a
  name whose variant with or without `www.` has such an address (one that does not resolve is no reason).
- **Redirects** (measured with 2.1.355): Claude itself follows only one that keeps scheme, port and
  host, or adds or removes `www.`. Any other target comes back to the agent as text, and opening it is
  a new call that is judged again.
- **What the check cannot see:** the request itself. The owner of a name can change its addresses between
  the check and the request, so that it leads to a local service. WebFetch always uses TLS (it upgrades
  `http`), so that local service would have to present a certificate this computer trusts for the
  attacker's own name.
- Claude sends the host name of each page to Anthropic before it opens it.

## Native context and dispatch

Before launch one store transaction reserves an independent native UUID, workspace and account scope
with the Turn. A fenced dispatch-intent transaction precedes the first user frame. Correlation must
match the reserved ID. Confirmed contexts resume only in the same workspace and account; an
unconfirmed possible dispatch is never resumed or rebound. Once its Turn has settled (no process of
it runs on), the next Turn starts a new native context under a new reservation instead of refusing
the Session for good. Native IDs and account
binding are not exposed.

## Questions and permissions

- The reader continues while questions wait. One native AskUserQuestion (request ≤24 KiB)
  maps to one interaction containing 1–4 questions in order. All answers must pass validation,
  including each question's `maxSelections`, before a single durable admission. The adapter joins
  selected labels and any custom text per question, then acknowledges the entire set after the
  single native write. An incomplete set leaves the interaction pending.
- Native cancellation expires the interaction without sending a stale answer.
- Read-only rejects writable permissions. Writer modes support bounded one-operation Edit/Write/Bash
  decisions; Bash approvals are [approved host execution](../../architecture/ai/provider-boundary.md#execution-authorities).
  Permission suggestions and persistent updates are never forwarded. Unknown control requests fail
  closed.
- No silence timeout applies while waiting for user input or a model/tool response.

## Settlement and errors

Terminal facts are held until the process owner has stopped the tree; a protocol outcome with
unverified settlement stays unknown. Abort with positive settlement becomes cancelled or
interrupted. Cancellation attempts native interrupt first, with a bounded forced-stop fallback; a
forced stop without a native result keeps the Engine claim unknown. The one exception is SpecFlow's
own stop of a process whose output it refused (below): once its tree is proven stopped it settles
`interrupted` (`host-stopped`). A writer outcome is published only after Engine settles the
receipt.

Native `api_error` results (including HTTP 429) become safe structured failures; native error prose
is excluded. Loss without an authoritative outcome (Claude ended on its own, the connection
failed, or a tree that cannot be proven stopped) stays unknown. Provider-supplied thinking text is
reasoning content; numeric `system/thinking_tokens` frames, foreground `tool_progress` metadata
(including the 30-second heartbeat whose parent is the open tool call itself) and
`system/permission_denied` for an open tool call (its error tool result follows) and the
`system/post_turn_summary` Claude sends before its result (2.1.312) are validated and ignored, and final native usage remains authoritative.
Result `usage` is per invocation (a resume reports only its own tokens; the cumulative `modelUsage`
is not used) and its `input_tokens` excludes cache reads and cache writes; `total_cost_usd` is
cumulative.

A frame type or `system` subtype the adapter does not know is ignored, never interpreted, at any
point of the Turn (before `system/init` too): the Turn shows one warning per kind ("Claude sent
output SpecFlow does not know (kind)") and the Runtime logs the kind, never the content
([ADR 0026](../../architecture/decisions/0026-agent-step-execution.md#trust-model-and-its-limits)).
`command_lifecycle` and `system/ui_invalidate` are known and ignored silently. The installation
probe and the usage read skip such frames before their answer in the same way.

A call to a tool the Turn does not have (its `--tools` list) opens an action like any other. Claude
answers it with an error result ("No such tool available"), so the action is shown as failed and the
Turn goes on. Only Claude's own refusal is accepted: that error, or an error result after
`system/permission_denied` for the call. Any other result, a failed command's error included, may
mean the tool ran: SpecFlow stops the process and names the tool. A Bash call that asks for background or unsandboxed execution is refused
when the Turn has Bash.

### Large tool results

Claude writes the file a tool returned twice in the line of its result: in `message` and in
`tool_use_result`. A picture or a PDF is base64 in both, and an edited file is in `tool_use_result`
with its whole earlier content. Measured with 2.1.355: 1.3 MB for a picture (Claude re-encodes it, so
the size of the file says little), 21 MB for a PDF of 8 MB, 1.6 MB for one edit of a file of that
size. Such a line does not end the Turn. From a `user` frame over the 1 MiB frame limit the adapter
drops `tool_use_result` and all but the start of each long base64 run
([framing](../../architecture/ai/provider-process-ownership.md#streams-and-framing)). It never
shortens another frame: SpecFlow answers a control request with the input that request carries.

The Session keeps of a picture or a PDF in a tool result, of any size, only its type and media type
(`"data":"[not kept]"`), never the content.

### Strict frames

Frames SpecFlow acts on stay strict: a malformed
init, tool call or result, permission request, user echo or result, invalid JSON, a broken stream,
and background work (`system/task_started`, `task_progress`, `task_notification`) end the Turn.
Such an end is SpecFlow's own stop: once the process tree is proven stopped the Turn settles
`interrupted` with the refusal as its reason (settlement `host-stopped`), and an agent attempt's
claim settles with it ([ADR 0027](../../architecture/decisions/0027-locks-released-only-on-positive-evidence.md):
the stop is positive evidence). Only a tree that cannot be proven stopped keeps it unknown.

## Telemetry

Per-invocation Turn tokens and cache counters, session-cumulative cost and plan limit windows; see
[Session telemetry](../api/session-telemetry.md). During a Turn, a native `rate_limit_event` updates
the window it reports (`five_hour` or `seven_day`) of the account's shared limits.

Account limits are also read without a Turn, by an explicit refresh or the Runtime's automatic
refresh ([cadence and bounds](../../architecture/ai/session-telemetry-observations.md#automatic-account-limits-refresh)):
a separate process with the launch profile above, initialized without a prompt, asks Claude Code's
experimental `get_usage` control request once with `skip_behaviors` (no scan of local transcripts)
and is disposed. It sends no prompt, consumes no model tokens and writes no transcript; the CLI
fetches the plan usage itself. Only the `five_hour` and `seven_day` rows are read (`utilization`,
0-100, and `resets_at`, truncated to whole seconds), with the window identities of
`rate_limit_event`. `utilization_precise` gives the finer value, except where `utilization` is 100:
the Agent SDK's types (0.3.358) say that a blocked account can read just under 100 in the precise one.
The answer's `extra_usage` says whether usage beyond the plan is on (`is_enabled`, and
`spend_limit_reached` not true); a [check of the limit](../api/session-telemetry.md#check-of-a-limit)
tells it to the owner and it is never stored. `is_enabled: false` was seen on an account without
credits; the answer after a purchase was not observed.
A read updates only the windows its answer reports: a window with no value
(for example `seven_day: null`) keeps its last observation, which turns stale on its own. The read
runs only for the checked installation and its current login. The
request is experimental (the Agent SDK names it
`usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`): availability is probed by asking, with
no version gate and no forced upgrade. An unknown-request error (an older CLI), a "not supported
in this context" error or an answer of another shape makes the read unavailable for that
executable until it changes (a login renewal keeps the verdict); any other error answer is a
failed read with backoff. `rate_limits: null` (no reading yet) records nothing and is not a
failure. In every case the last observation stays, turning stale, and Claude stays ready.

An automatic read runs with the installation of the last successful check and its login, without
reading the credentials again; one inspection follows it before publication. When Claude Code has
renewed its access token since (the login fingerprint changed, the executable and account did
not), that inspection runs the check again instead of failing. Claude Code treats an access token
within five minutes of its expiry as expired and renews it itself, so a read in that window may
rewrite `.credentials.json`, as any Claude process could (not verified for `get_usage`); with a
token valid for longer, a read left the file unchanged (measured with Claude Code 2.1.312).

## Limits

- Restricted adapter profile, not an OS sandbox or every Claude CLI feature: detached/background
  execution, external customizations, hooks and other MCP servers stay outside it.
- Login and settings are owned by the external CLI and must stay consistent while an invocation
  runs.
- Automated tests use controlled processes and synthetic credentials only
  ([testing policy](../../engineering/shared/testing.md)).
