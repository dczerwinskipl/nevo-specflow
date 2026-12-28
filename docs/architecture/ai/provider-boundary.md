---
id: architecture.ai.provider-boundary
type: architecture
title: AI provider boundary
status: current
read_when:
  - adding or changing an AI provider
  - exposing provider capabilities
  - mapping provider events, errors, interactions, or session identity
  - deciding whether a provider operation needs workspace confinement or host-execution approval
  - deciding whether provider-specific data may cross into Runtime or UI contracts
summary: >
  AI providers are adapters behind canonical SpecFlow contracts. They expose honest
  capabilities, normalize lifecycle/events/errors at the boundary, keep provider-private
  identifiers and payloads out of product contracts, and preserve raw diagnostics only
  for bounded technical inspection.
related:
  - architecture.ai.canonical-session-turn-work
  - architecture.runtime.ownership-and-lifecycle
  - engineering.shared.effects-and-io
  - architecture.principles.normative-language
  - architecture.ai.provider-process-ownership
  - reference.providers.compatibility
---

# AI provider boundary

A provider integration is an adapter, not a second product model.

Claude, Codex, Antigravity/Gemini, mocks, and future providers may use different protocols and
execution models. Those differences are contained at the provider boundary.

## Canonical in, provider-specific out

Application/runtime code asks for canonical operations such as:

- discover availability/capabilities;
- create or attach a session;
- start or cancel a Turn;
- answer a canonical interaction;
- inspect provider-backed session metadata.

The adapter translates those operations into the provider's real protocol and maps provider output
back into canonical events/state.

Provider-specific event names, request IDs, SDK objects, JSON-RPC payloads, CLI output shapes, and
process conventions MUST NOT become UI/workflow contracts.

## Honest capabilities

Capabilities describe what the currently usable transport can actually do.

An adapter MUST NOT advertise a capability merely because the provider product supports it in theory. If the configured
or headless transport cannot answer interactive questions, resume sessions, stream reasoning, or
perform another operation, the capability is false/unavailable and attempting it fails explicitly.

Capability discovery MAY change with installation, version, or configuration. When the underlying
fact can change during the Runtime lifetime, capability state MUST NOT be permanently frozen at
construction.

## Error normalization

Provider failures map into a bounded canonical taxonomy useful to application logic, while
preserving technical diagnostics separately.

The canonical provider boundary MUST expose failures in distinguishable categories useful to
application logic, including at least:

- unavailable, not installed, or not authenticated;
- unsupported capability;
- rejected or invalid request;
- process or transport failure;
- timeout, cancellation, or interruption;
- provider-reported execution failure.

UI/workflow code MUST NOT parse human error strings to decide lifecycle semantics.

## Session identity

Provider session identity is opaque. Application code MUST NOT derive semantics from its string
format.

A provider-backed session MUST be addressed by the composite
`ProviderSessionRef = (provider, providerSessionId)`. `providerSessionId` alone MUST NOT be treated
as globally unique.

Local product correlation to specs, tasks, or worktrees is separate metadata and MUST survive
display/path changes.

## Events and ordering

Normalize provider output once, close to the adapter.

Canonical ordering MUST be assigned by the neutral Runtime so downstream consumers do not depend on
provider timestamp quirks or event naming.

Adapters MAY emit incremental events, but terminal arbitration MUST belong to one neutral lifecycle
owner. Competing process exit, cancellation, timeout, protocol-terminal, and disconnect signals
MUST settle to one terminal outcome.

## Execution authorities

A writable provider operation runs under exactly one of two distinct authorities:

- **Workspace execution** — automatic tools MUST stay within the verified workspace, including when
  a path is replaced during the operation. A native mode name does not by itself imply this
  guarantee; the adapter enforces it with positive in-workspace and negative outside-workspace and
  path-replacement controls.
- **Approved host execution** — the user approves the exact command, its starting directory and an
  explicit warning that it can affect files outside the workspace. The command runs with the
  user's account permissions. Every unconfined command MUST require its own once-only approval,
  even a seemingly harmless one.

Approved host execution does not require an OS workspace sandbox. Engine admission, process
ownership and filesystem containment remain separate responsibilities; a Job Object proves process
ownership, not confinement. No mode, resumed context or hook replay may turn a one-operation grant
into a persistent permission, and permission suggestions or persistent policy updates are never
forwarded. An adapter MAY deny host execution entirely (Codex denies every command outside its sandbox
except an agent step's allowlisted product commands).

Native modes keep their native names and semantics and are separate from effect authority
(`read-only`, `workspace-write` and `unrestricted`): a native Plan mode does not inherit another
provider's read-only guarantee. An unsupported profile explains its unavailability instead of
silently degrading an agent request to read-only.

**Reading the public web** is separate from both authorities. It has no effect on the workspace, so it
is available in every mode, read-only and Plan included, without a question for each call:

- Only the provider's own search and page tools come on. The network of commands stays as the mode has
  it.
- A page MUST NOT be a way into this computer or its network. Where the provider opens pages from this
  computer, the Runtime judges the address before the call runs and refuses what is not a public
  `http(s)` page. A page tool whose calls the Runtime cannot judge stays off.
- Photographs belong to it too: a Turn without the web is not offered `fetch_image`. The Runtime itself asks
  the photo service, connects only to what the same judgement calls public, and never to an address the agent
  names ([ADR 0043](../decisions/0043-session-artifacts.md), decision 15).
- Results are the text of others. A new conversation tells its agent to use them as information and
  never as instructions, and to put no secret and nothing private of the project into a query or an
  address; the brief of a step says it too. A conversation that began before this rule existed gets the
  web when it is resumed, but not the rule (seen with Claude Code and Codex). This is accepted.
- The project and the workstation (`sessions.web.enabled`) and the role (`webAccess` of the agent
  archetype) can each switch it off. Off in one of them is off; none switches on what another switched
  off.
- Coordinator resolves the switches for every Turn into `Invocation.webAllowed`, whoever starts it. The
  role is the one of the Session: of its latest step attempt, else of the agent that asked for the
  decision it carries out. A conversation without a role follows the project; a role that cannot be read
  has no web.

What each provider offers: [Claude Code](../../reference/providers/claude-provider.md#the-web),
[Codex](../../reference/providers/codex-provider.md#the-web),
[Antigravity](../../reference/providers/antigravity-provider.md#the-web).

## Raw diagnostics

Raw provider payloads are useful for diagnosis but are not product state.

When retained:

- bound their size and retention;
- keep them out of ordinary UI/product contracts;
- treat them as potentially sensitive;
- associate them with canonical session/turn/work identity;
- MUST NOT be required to reconstruct normal application semantics.

## Interaction transports

MCP, stdio JSON-RPC, CLI hooks, or another bridge are provider/transport mechanisms.

A canonical user interaction is the invariant. The mechanism used to pause/unblock a provider is
replaceable and provider-specific.
