---
id: docs.architecture-decisions-readme
type: hub
title: Architecture Decision Records
status: current
summary: >
  Index of ADRs. Each ADR captures one durable, cross-cutting decision, its context,
  and its consequences.
---

# Architecture Decision Records

An ADR records a decision that is durable and cross-cutting. Routine local choices do not get
an ADR. Use [`../../templates/adr-template.md`](../../templates/adr-template.md).

- [0001 — Record architecture decisions](0001-record-architecture-decisions.md)
- [0002 — Toolchain selection](0002-toolchain-selection.md) — superseded by [0010](0010-toolchain-policy-and-version-sources.md)
- [0003 — Branch and release model](0003-branch-and-release-model.md)
- [0004 — MIT license](0004-mit-license.md)
- [0005 — Repository tooling is separate from the product API](0005-repository-tooling-is-separate-from-the-product-api.md)
- [0006 — The product ships as a single bundled artifact](0006-product-ships-as-a-single-bundled-artifact.md) — superseded by [0011](0011-product-artifact-packaging-and-pnpm-compatibility.md)
- [0007 — Documentation architecture and taxonomy](0007-documentation-architecture-and-taxonomy.md)
- [0008 — Product naming and surfaces](0008-product-naming-and-surfaces.md)
- [0009 — Product package build model](0009-product-package-build-model.md)
- [0010 — Toolchain policy and version sources](0010-toolchain-policy-and-version-sources.md)
- [0011 — Product artifact packaging and pnpm compatibility](0011-product-artifact-packaging-and-pnpm-compatibility.md)
- [0012 — Product package topology and dependency direction](0012-product-package-topology-and-dependency-direction.md) — amended by [0023](0023-neutral-workflow-coordinator-and-manual-execution.md)
- [0013 — Engine-owned scoped commits and protected branches](0013-engine-owned-commits-and-protected-branches.md) — amended by [0050](0050-close-through-a-pull-request.md)
- [0014 — Feature-owned operation lists over a shared operation model](0014-feature-owned-operation-lists.md)
- [0015 — The Specification manifest is the document registry](0015-specification-manifest-as-document-registry.md) — amended by [0024](0024-tasks-are-resources.md)
- [0016 — Document operations: immediate write, queued Engine-owned commit](0016-engine-owned-document-commits.md) — amended by [0018](0018-engine-commit-policy-and-manual-commit.md)
- [0017 — Definitions are project data files](0017-definitions-as-project-data.md)
- [0018 — Engine commit policy, uncommitted-changes ledger and manual commit](0018-engine-commit-policy-and-manual-commit.md) — extended by [0044](0044-git-remote.md)
- [0019 — One workflow kernel for Specifications and Tasks, agent archetypes and automatic continuation](0019-workflow-kernel-and-automatic-continuation.md) — amended by [0023](0023-neutral-workflow-coordinator-and-manual-execution.md), [0024](0024-tasks-are-resources.md), [0030](0030-session-policy-and-session-groups.md) and [0041](0041-a-run-carries-its-workflow-definition.md), implemented by [0042](0042-automation-of-a-specification.md)
- [0020 — Documentation discovery is a product capability](0020-documentation-discovery-is-a-product-capability.md) — amended by [0022](0022-workspace-scoped-documentation-reader.md)
- [0021 — Product-neutral AI semantic search engine](0021-product-neutral-ai-semantic-search-engine.md)
- [0022 — Workspace-scoped documentation reader](0022-workspace-scoped-documentation-reader.md) — amended by [0045](0045-close-ends-before-its-worktree-is-removed.md)
- [0023 — Neutral workflow coordinator, SpecFlow adapter and manual execution](0023-neutral-workflow-coordinator-and-manual-execution.md) — amended by [0030](0030-session-policy-and-session-groups.md)
- [0024 — Tasks are resources of their Specification](0024-tasks-are-resources.md)
- [0025 — The demo Runtime runs the Engine's workflow in memory](0025-demo-runs-the-engine-in-memory.md)
- [0026 — Agent step execution](0026-agent-step-execution.md) — amended by [0028](0028-agent-executions-scoped-to-their-checkout.md), [0030](0030-session-policy-and-session-groups.md), [0031](0031-agent-notes.md), [0032](0032-agent-note-lifecycle.md), [0033](0033-task-scope-permission-and-readiness.md), [0034](0034-decision-requests-are-escalated-agent-notes.md), [0035](0035-held-suspension-of-an-agent-attempt.md), [0036](0036-interrupted-agent-attempt.md), [0037](0037-discarded-work-snapshot.md), [0038](0038-specification-branch-update.md) and [0049](0049-saved-answer-to-an-agents-result.md)
- [0027 — A lock is released only on positive evidence that its owner is gone](0027-locks-released-only-on-positive-evidence.md)
- [0028 — An agent execution claims its checkout, not the project](0028-agent-executions-scoped-to-their-checkout.md)
- [0029 — The owner commits chosen files of a checkout](0029-owner-commit-of-checkout-files.md) — amended by [0031](0031-agent-notes.md)
- [0030 — Session policy, session groups and the owner's Session choice](0030-session-policy-and-session-groups.md) — amended by [0036](0036-interrupted-agent-attempt.md)
- [0031 — Agent notes are committed, create-only records of a Specification](0031-agent-notes.md) — amended by [0032](0032-agent-note-lifecycle.md) and [0034](0034-decision-requests-are-escalated-agent-notes.md)
- [0032 — Agent notes have a lifecycle of append-only events](0032-agent-note-lifecycle.md) — amended by [0034](0034-decision-requests-are-escalated-agent-notes.md)
- [0033 — Task scope: declared permission and readiness condition](0033-task-scope-permission-and-readiness.md)
- [0034 — Decision requests are escalated agent notes](0034-decision-requests-are-escalated-agent-notes.md)
- [0035 — An agent suspension with uncommitted work waits for the owner](0035-held-suspension-of-an-agent-attempt.md) — amended by [0036](0036-interrupted-agent-attempt.md) and [0037](0037-discarded-work-snapshot.md)
- [0036 — An interrupted agent attempt ends without a result, and a new attempt continues the step](0036-interrupted-agent-attempt.md) — amended by [0037](0037-discarded-work-snapshot.md)
- [0037 — An agent attempt's uncommitted work is committed, set aside or discarded through one snapshot operation](0037-discarded-work-snapshot.md)
- [0038 — A Specification branch is updated from its integration branch by a merge the Engine journals and concludes](0038-specification-branch-update.md) — amended by [0044](0044-git-remote.md) and [0048](0048-what-the-git-host-merges.md), extended by [0051](0051-repository-of-the-project.md)
- [0039 — A Specification's branch commits are readable with project-wide repository.view](0039-branch-commits-readable-with-repository-view.md) — extended by [0051](0051-repository-of-the-project.md)
- [0040 — Findings of a workflow run keep their state until they are settled](0040-findings-of-a-workflow-run.md)
- [0041 — A run carries the workflow definition it started with](0041-a-run-carries-its-workflow-definition.md)
- [0042 — Automation starts the recommended agents of a Specification through the ordinary start](0042-automation-of-a-specification.md)
- [0043 — A Turn publishes artifacts through a port of its own, kept by the Sessions that show them](0043-session-artifacts.md)
- [0044 — The Engine fetches, pushes and pulls through one remote port, and compares with the remote's integration branch](0044-git-remote.md) — extended by [0046](0046-pull-requests-of-the-git-host.md) and [0051](0051-repository-of-the-project.md), amended by [0048](0048-what-the-git-host-merges.md) and [0050](0050-close-through-a-pull-request.md)
- [0045 — A Close ends when it is merged and bound; its worktree is removed after that](0045-close-ends-before-its-worktree-is-removed.md) — amended by [0050](0050-close-through-a-pull-request.md)
- [0046 — The Runtime reads pull requests and checks through one provider port, with the credentials the user already has](0046-pull-requests-of-the-git-host.md) — extended by [0048](0048-what-the-git-host-merges.md) and [0051](0051-repository-of-the-project.md), amended by [0050](0050-close-through-a-pull-request.md)
- [0047 — An unfinished Git operation in a checkout holds agents, commits and Close by one rule](0047-one-rule-for-an-unfinished-git-operation.md)
- [0048 — The Git host decides whether a pull request can be merged, and Update branch takes into account what it merged](0048-what-the-git-host-merges.md) — amended by [0050](0050-close-through-a-pull-request.md), extended by [0051](0051-repository-of-the-project.md)
- [0049 — The owner's answer to an agent's result is saved while an agent works](0049-saved-answer-to-an-agents-result.md)
- [0050 — A Specification is closed through a pull request that holds nothing but its archive](0050-close-through-a-pull-request.md)
- [0051 — The Repository of the project reads Git and the Git host apart, and a branch is read and written by its name](0051-repository-of-the-project.md)
