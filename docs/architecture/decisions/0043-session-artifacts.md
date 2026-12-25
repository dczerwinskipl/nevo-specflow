---
id: adr.0043-session-artifacts
type: adr
title: 'A Turn publishes artifacts through a port of its own, kept by the Sessions that show them'
status: current
date: 2026-12-25
scope: specflow
areas: [ai, runtime, security]
tags: [sessions, artifacts, read-only, plan-mode, mcp, access-control]
summary: >
  An artifact is a model of its own, independent of its format and of the provider. Every Turn, also
  one that only reads, gets a port with three operations: publish, list and read. The port is not the
  broker of agent step execution. References from Sessions are the only thing that keeps an artifact,
  a person reads it only through a Session they may view, and each provider carries the same three
  tools in the way it supports.
related:
  - architecture.ai.provider-boundary
  - adr.0026-agent-step-execution
  - ideas.session-artifacts
  - architecture.ai.session-storage-and-lifecycle
---

# 0043 — A Turn publishes artifacts through a port of its own, kept by the Sessions that show them

## Status

Current. Owner decisions of 2026-12-25. The contract, with its limits, is in the
[specification of session artifacts](../../ideas/session-artifacts/README.md#contract-of-pr-2).

## Context

An agent that designs or explains something can answer only in text. Images, diagrams and documents had
to become files of the project first, which a Plan Turn may not write, and which do not belong in a
repository before anybody accepted them. Each provider has a feature of this kind, each another one,
tied to its own account or its own application.

## Decision

1. **The model knows no format and no provider.** An artifact has an id, a type, a title and numbered
   versions that never change. The provider and the model are facts of a version. A new format adds a
   type and a way to show it, not another model, store or access rule. One application service checks,
   limits and stores; an adapter only carries the call.
2. **A Turn gets a port with exactly three operations**: publish, list and read. It is bound to the
   Session, the Turn, the invocation and the checkout, and it ends with the Turn. No input names a
   destination.
3. **The port stands beside the broker of
   [ADR 0026](0026-agent-step-execution.md), and a read-only Turn may have it.** The broker writes to
   the project in the name of an agent, so a Turn that only reads has none, and that stays so. The port
   writes to the state of the Runtime only: it holds no environment value, starts no command, calls no
   operation of the Engine and changes no file of the project. A `path` is read under the workspace
   file rules. Every Turn therefore gets it, whatever its work mode and whoever started it.
4. **References alone keep an artifact.** A Session refers to what it published and to what its answers
   show. An artifact has no owner: when the last Session that refers to it is deleted, it goes too.
   The reference of an answer is recorded in the transaction of the answer, only for a version that
   exists and that the agent may read.
5. **Access goes through a Session.** The agent reads the artifacts of its Session and of the
   Specification of that Session. A person reads what a Session they may view published or shows, so
   showing an artifact in a Session shares it with everybody who may view that Session. An artifact
   that is missing and one that is not allowed get the same answer.
6. **Each provider carries the same tools its own way.** Claude Code takes them over its control
   protocol. Antigravity gets them from the local bridge of the Turn, Codex from a local server that
   exists for one process. Both servers accept only the token of the invocation. An adapter allows the
   three exact tool names, never a whole server, and refuses calls before the start of the Turn was
   verified. Codex withholds the token from the commands the agent runs.
7. **A transcript holds facts, not content.** It keeps the size of what was published, the facts of
   what was read and the number of what was listed. The content is in the artifact, and a reader of the
   Session may not know the other artifacts of the Specification.

## Consequences

- Plan and read-only Turns can show their result, and still cannot write to the project.
- The store of Sessions has tables that outlive a Session, and content files beside the database that a
  sweep has to follow ([storage](../ai/session-storage-and-lifecycle.md#artifacts)).
- Deleting the Session that published an artifact does not take it away from Sessions that show it.
- An artifact is not a document of the project. Handing an accepted version over to the Specification is
  a later step, through the Engine.

## Rejected

- **A capability of the broker for read-only Turns.** It would end the rule that such a Turn has none,
  for a write that is not a write to the project.
- **A command of the product CLI.** A Plan Turn of Claude Code has no shell, and that of Codex has no
  network in its sandbox.
- **Files in the checkout.** Plan forbids them, and proposals would mix with the work to commit.
- **Artifacts owned by their Session.** An answer in another Session would lose what it shows.
