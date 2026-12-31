# Git Process Reduction Spike (#613)

- **Base commit:** `8e59d0311` (`main` — `feat(git): show the project repository with every branch and pull request (#605)`)
- **Environment measured:** Windows (`win32 x64`), Node `v24.20.0`, `git version 2.44.0.windows.1`
- **Decision:** Stay on official **Git CLI** (no `libgit2`, `gitoxide`, or `isomorphic-git` in production).
- **Report (PDF):** [`nevo-specflow-git-spike-report-v2.pdf`](./nevo-specflow-git-spike-report-v2.pdf)

---

## 1. Confirmed Measurements vs Performance Hypotheses

### Confirmed measurements (directly observed)

- **Integration test Git share (Windows):**
  - `read-path-spawns.test.ts`: **281 Git processes**, `8.01s` sum of Git durations out of `9.60s` wall-clock test time (**83.4%**).
  - `project-repository.test.ts`: **2,158 Git processes**, `63.41s` sum of Git durations out of `76.27s` wall-clock test time (**83.1%**).
  - `attempt-commit.git.test.ts` (6 passed, 13 failed): **698 Git processes**, `16.96s` sum of Git durations out of `31.24s` wall-clock.
- **Engine test profile sample (`10,271` processes = `313.81s` sum of durations):**
  - Top 3 subcommands: `rev-parse` (**3,757 / 36.6%**, `110.01s`), `check-ignore` (**2,005 / 19.5%**, `59.49s`), `worktree list` (**1,782 / 17.3%**, `53.37s`).
  - `rev-parse` breakdown (`4,001` calls): `--show-toplevel --git-common-dir` (**46.9%**), `--git-common-dir` (**10.5%**), `--git-path ...` (**12.8%**), `HEAD` / `HEAD^{commit}` (**12.5%**), `MERGE_HEAD`/`CHERRY_PICK_HEAD`/`REVERT_HEAD` (**10.8%**).
- **Scenario measurements (Windows):**
  - `Startup (bootstrapProjectHome)`: **19 procs**, `581.3ms` wall / `498.8ms` sumGit.
  - `Create spec + linked worktree`: **197 procs**, `6,146.2ms` wall / `5,385.4ms` sumGit.
  - `Refresh Repository (1x)`: **7 procs**, `75.8ms` wall / `173.7ms` sumGit.
  - `Refresh Repository (3x parallel)`: **21 procs (3x multiplication)**, `85.9ms` wall / `766.9ms` sumGit.
- **Runtime 5-minute idle test (`301.27s` total):**
  - `150s` with 0 clients: **0 Git processes** (`0.0ms`).
  - `150s` with 3 open SSE clients (`/api/operations/events`): **0 Git processes** (`0.0ms`).
- **PoC benchmarks (`NEvo` & `SpecFlow`):**
  - `git cat-file --batch-command --buffer` (30 blobs, 1 proc): **1.30–1.37ms** warm (`34.8–44.6ms` cold) vs 30 separate `cat-file blob` processes (**174.7–199.1ms** parallel, **1,068.3ms** sequential).
  - `git check-ignore --stdin -z` (50 paths, 1 proc): **36.52ms** (`NEvo`) / **43.95ms** (`SpecFlow`) vs 50 separate processes (**1,808.1ms** / **1,936.9ms**).
  - `core.fsmonitor=true` vs `OFF` (`status --porcelain=v2 --branch`): `NEvo` **81.90ms vs 67.76ms**; `SpecFlow worktree` **71.22ms vs 58.25ms** (`fsmonitor` was slower by ~13–14ms on repos of this size).
  - `isomorphic-git` (`1.47.3`): failed on linked worktrees (`NotFoundError: Could not find refs/heads/...`) and was 10–5500× slower on `statusMatrix` / `readBlob`.

### Caveats & Explicit Gaps

- **SSE clients vs full UI:** The 5-minute Runtime idle test measured open SSE streams (`/api/operations/events`), **not** a full browser UI driving periodic polling or user navigation.
- **Full `post-turn` not directly measured end-to-end:** Turn-level `post-turn` overhead (`8.30s` median on Claude in NEvo dogfooding) was measured from `sessions.sqlite`; isolated `attempt-commit` Git cost was profiled via `attempt-commit.git.test.ts`, not a full live Runtime turn-completion trace.
- **Linux and macOS not measured:** Only `win32 x64` was available; use `git-bench-crossplatform.mjs` to collect Linux/macOS numbers.

### Performance Hypotheses (to be verified in #615–#619)

- Projected **55–70%** Git process reduction in Engine tests via semantics-aware `rev-parse` coalescing, `check-ignore --stdin -z`, and `worktree list` optimization (**#615**, **#616**) — **hypothesis**, because identical `(cwd, args)` calls cannot all be blindly cached across external mutations and critical Engine locks.
- Projected **< 50–100ms** latency for Git MCP tools (**#619**, depending on **#610**) vs `9.25s` avg in Claude Bash — **hypothesis** to be verified end-to-end.

---

## 2. How to Run the Benchmarks & Instrumentation

### Cross-platform Git CLI & batch benchmark (Windows / Linux / macOS)

```bash
node tools/benchmarks/git-processes/git-bench-crossplatform.mjs /path/to/repo
```

### `check-ignore --stdin -z` & `fsmonitor` PoC

```bash
node tools/benchmarks/git-processes/poc-check-ignore-fsmonitor.mjs
```

### Profiling Vitest Engine tests via `diagnostics_channel`

`packages/specflow-engine/src/git/process-shared.ts` emits `nevo.specflow.engine.git-process-end` (`{ cwd, args, pid, durationMs, code }`) when subscribers are attached:

```bash
GIT_PROFILER_LOG=/tmp/git-profile.jsonl \
NODE_OPTIONS="--import file://$(pwd)/tools/benchmarks/git-processes/git-profiler-import.mjs" \
pnpm --filter @nevo/specflow-engine exec vitest run test/read-path-spawns.test.ts
```

---

## 3. Follow-up Issues

- **#615** — Reduce redundant `rev-parse` calls and add semantics-aware request coalescing
- **#616** — Batch `check-ignore` via `--stdin -z` and optimize `worktree list`
- **#617** — Persistent Git object reader via `cat-file --batch-command`
- **#618** — Consolidate remaining Git CLI calls and add shared instrumentation respecting package boundaries
- **#619** — Wire Git MCP tools (#610) to optimized Runtime Git layer
