# Decisions

## Context

The demo duplicates the Create, document-write and Session-allocation transport under `/api/demo/**`. Converging it onto the project routes forces four choices with lasting consequences. The owner made them during requirements gathering (2026-11-25). Everything else follows the proposal in `docs/ideas/demo-api-convergence.md`.

## Options

**D0 – Scope.** (a) all batches A–E in one Specification; (b) A–C and E, with Sessions deferred; (c) A–B only.

**D1 – Demo Session on the shared route.** (a) a provider-free Session in the shared in-memory Session store, with Turn start refused as `unavailable`; (b) a scripted mock provider that runs canned Turns; (c) refuse Session creation in demo.

**D2 – `new-worktree` Create target in demo.** (a) report it unavailable in Create options and refuse it on Create with a typed code; (b) keep simulating it, with a mode-neutral `simulated` fact in the shared schemas.

**D3 – Fault-injection scenarios.** (a) a test-only injected port (a faulting in-memory operation port given as a Runtime dependency); (b) keep the `x-demo-scenario` header, accepted only under a test-only Runtime option.

## Decision

- **D0: (a).** Full convergence in this Specification. The demo API reference is retired when the last demo route goes.
- **D1: (a).** The demo creates real, provider-free Session records through `POST /api/specs/:specId/sessions` and serves them through the managed Session routes. Starting a Turn is refused on the same route with a typed `unavailable` capability. Nothing invents a prompt, response or Turn.
- **D2: (a).** The demo creates Specifications only in its registered workspaces. `new-worktree` is unavailable with a reason, and the demo-only `simulated-worktree` location schema is removed. While writing the Specification, the reason was fixed to the existing Create options value (`newWorktree: { status: 'disabled', reason: 'git-disabled' }`) instead of a new one. The demo then reads as a Git-disabled project everywhere (see `backend.md` section 1).
- **D3: (a).** Scenarios are reached only through an injected test port. No header or body field exists, and public schemas and OpenAPI carry nothing about scenarios.

## Consequences

- The UI loses its demo-only creation, document and Session code paths and its `runtimeMode` branches for them. Demo UX now shows exactly the project screens, with capability refusals where the demo cannot act.
- The demo can no longer show a simulated new worktree, a live Session conversation or a simulated commit. Those effects are reported unavailable instead.
- The shared contracts may need mode-neutral capability facts (new-worktree availability with a reason; Turn start availability with a reason). Project mode can use these too.
- Scenario-driven tests change from HTTP inputs to injected ports. The `demoScenarios` Runtime option and `DEMO_INVALID_SCENARIO` go away.
- A scripted mock provider (D1 b) is still possible as a separate, later change behind the provider port.
