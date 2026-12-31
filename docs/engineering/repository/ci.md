---
id: engineering.repository.ci
type: engineering
title: Continuous integration
status: current
read_when:
  - understanding what CI runs on a pull request
  - a required check is failing or missing
  - reproducing a CI failure locally
  - changing CI or required checks
summary: >
  Repository quality, affected package execution, dependency review, cross-platform artifact smoke,
  CodeQL, Chromatic visual regression, and the stable checks required by protected branches.
related:
  - engineering.repository.local-setup
  - engineering.repository.dependencies-and-security
  - architecture.repository-structure
---

# Continuous integration

## Workflows

- `ci.yml`: repository quality, affected typecheck/tests/build, Dependency Review on pull requests,
  and the packaged-product smoke matrix.
- `windows-smoke.yml`: small Windows slice on pull requests that touch Create/persistence code
  (see [Windows smoke](#windows-smoke)).
- `chromatic.yml`: shared Storybook publishing and visual regression on demand, plus automatic baseline publishing on `main`.
- `codeql.yml`: JavaScript/TypeScript CodeQL on pull requests, protected-branch pushes, and weekly.
- `pr-title.yml`: Conventional Commit PR-title validation.
- release workflows: see [releasing](releasing.md).

## Main CI jobs

`quality` runs the canonical repository gate and affected typecheck. Test planning resolves the
Turbo test graph into independent package jobs; `verify tests` is their stable aggregate status.
`build` runs affected builds.

A package listed in `tools/ci-package-shards.mjs` runs as several jobs, one per part
(`vitest run --shard=<part>/<parts>`): the Runtime suite runs as `test (@nevo/specflow-runtime 1/2)`
and `test (@nevo/specflow-runtime 2/2)`, since in one job it took 14-19 minutes against the
20-minute limit, the Engine suite as two for the same reason (11-20 minutes), and the Storybook
corpus as three (`test (tool/storybook 1/3)`), since in one job it took 13-19 minutes. A pull
request runs only the Engine unit tests, in one job (`test (@nevo/specflow-engine)`). Vitest assigns every test file to exactly one part, and
`node tools/ci-package-shards.mjs --audit` (run by `plan tests`) fails when the parts do not
partition the package's test files. All parts are matrix entries of the same job, so
`verify tests` fails when any part fails. Run one part locally with
`pnpm exec turbo run test --filter=@nevo/specflow-runtime -- --shard=1/2`.

The quality job also runs the lightweight Python tests for the documentation retrieval-cost
benchmark, using its pinned tokenizer dependency in a temporary virtual environment. These tests
use controlled CLI responses; they never build historical worktrees or query a model endpoint.

On pull requests, Turbo compares the PR base/head and selects changed packages plus downstream
dependents. On pushes to `main` and `release/v*`, package tasks run across the full graph.

Repository-wide formatting, docs/agent validation and version transition checks are not
affected-filtered.

Lint is a per-package Turbo task (`lint`, see [Lint](#lint)). The `quality` job runs it for every
package through `pnpm check:quality`, but each package result is cached by its inputs, so unchanged
packages replay from the restored Turbo cache instead of re-running ESLint.

## Lint

`pnpm lint` is `turbo run lint //#lint:root`:

- every workspace package (`packages/*`, `tools/*`, `examples/*`) has its own `eslint.config.mjs`
  and a `lint` script (`eslint .`). The config composes the shared base `eslint.base.mjs` and the
  reusable fragments in `tools/eslint/` (package direction rules, SpecFlow UI module ownership,
  i18n copy rule, React Hooks, Runtime ownership, test/story relaxations) and scopes typed linting
  to the package (`tsconfigRootDir`), so one run never builds a TypeScript program over other
  packages' sources and stays well inside the default Node heap;
- the `lint` task depends on `^build` (typed linting resolves workspace dependencies through their
  declarations or, for UI packages, source path mappings) and hashes the package files plus
  `eslint.base.mjs` and `tools/eslint/*.mjs`, so a shared rule change re-lints every package and a
  package change re-lints only that package and its dependents;
- `//#lint:root` (`pnpm lint:root`, not cached) lints the files that belong to no package (root
  config, `eslint.base.mjs`, repository scripts and `tools/eslint`) and runs
  `tools/eslint/check-coverage.mjs`, which fails when a tracked source file is not linted by
  exactly one config or a package lacks its config or `lint` script. Adding a package therefore
  requires an `eslint.config.mjs` and a `lint` script.

## Storybook tests on pull requests

The `test (tool/storybook)` jobs run the shared Storybook stories (`vitest run --project=storybook`:
play functions, contract and axe checks). `main`, nightly and manual runs run every story file, in
three parts. A pull request runs only the story files whose code it changes, chosen by
`tools/ci-storybook-scope.mjs` in the `plan tests` job:

1. It bundles every story file from source with esbuild, once from the base of the pull request and
   once from the merge that the jobs test. npm packages stay external.
2. A story file runs when its two bundles (code, styles, assets) differ. The bundler follows a
   barrel such as `@nevo/ui` to the modules the story uses and drops types, comments and unused
   exports, so a change that leaves the bundle identical runs nothing.
3. The message catalogues are compared by message, because every translated story imports them
   whole. A changed message runs the stories whose code names its key, or the beginning of a key
   built at run time (``t(`notes.kind.${kind}`)``).

| Change                                                                                                                                        | Stories run on the PR                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| a module, style, asset or story                                                                                                               | the story files whose bundle contains the changed code |
| a translation                                                                                                                                 | the story files whose code names the message           |
| Runtime, Engine, documentation, types or comments only                                                                                        | none                                                   |
| what every story loads: `preview.ts` and its imports, all styles of Nevo UI, the design tokens                                                | all                                                    |
| Storybook and its configuration, the lockfile, a package's `package.json` or `tsconfig`, the build of Nevo UI, shared build tooling, `ci.yml` | all (`FULL_PATTERNS` in the script)                    |
| a bundle that cannot be built, `import.meta.glob` or another import esbuild does not follow                                                   | all                                                    |

About 57 story files mount the whole application (they import `app/router`), and they hold about 60% of
the corpus time. A change to any screen changes their code, so they run on almost every
pull request that touches `packages/specflow-ui`. A story that needs only a screen should not import
the router.

The script also prints the number of parts, from the measured seconds per story file: one job up to
about 200 seconds of stories, at most three. Story files still run one after another inside a job (see
`tools/storybook/vitest.config.ts`). All jobs count towards `verify tests`; when no story is
affected there is no Storybook job. The `plan tests` log shows the chosen story files and the reason.

Run the same scope locally (it compares commits, not uncommitted changes):

```bash
node tools/ci-storybook-scope.mjs origin/main HEAD   # prints {"mode","filters","parts","reason"}
pnpm exec turbo run test --filter=nevo-repo-storybook                         # every story
pnpm exec turbo run test --filter=nevo-repo-storybook -- <story file...>      # chosen story files
pnpm exec turbo run test --filter=nevo-repo-storybook -- --shard=1/3          # one part
node tools/ci-storybook-scope.mjs --self-test
```

## Dependency Review

Pull requests run the official Dependency Review Action and fail when a newly introduced dependency
has a known vulnerability of moderate severity or higher. Its stable check name is
`dependency review`.

## Runtime OpenAPI document

`docs/reference/api/openapi.generated.json` is the committed copy of the Runtime OpenAPI document
(see [Runtime OpenAPI document](../../reference/api/openapi.md)). The `engine transport smoke` job
runs `pnpm api:openapi --check` right after it builds `@nevo/specflow-runtime`, so the check adds
no build. It runs when that job's relevance gate matches, which includes every change to the Runtime and its
workspace dependencies (`packages/specflow-runtime/`, `packages/specflow-contracts/`,
`packages/specflow-engine/`, `packages/authorization/`, `packages/workflow/`, `packages/specflow-docs/`,
`packages/ai-semantic-search/`), where the route schemas and the schemas
they reuse live, and to the generated file itself; the failure counts towards `verify tests`.

The check regenerates the document, validates it as OpenAPI 3.1 and fails with
`The generated OpenAPI document is invalid:` and the list of problems when the document is not
valid, or with ``docs/reference/api/openapi.generated.json is stale: run `pnpm api:openapi`.`` when
the committed bytes differ. Fix it by running `pnpm api:openapi` and committing the result; the API change is then
visible in the pull request diff (`.gitattributes` keeps this generated file diffable). Routes
without a response schema are printed to stderr as information and never fail the check.

## Packaged product smoke

A dedicated matrix runs `packages/specflow/test/packaging.smoke.test.ts` on:

- Ubuntu;
- Windows;
- macOS.

It packages and installs the actual tarball outside the workspace and executes the installed CLI and
Runtime. `product smoke` is the aggregate required check. The full package test suite is not
duplicated across operating systems.

## Windows smoke

The full Windows suite (`engine-filesystem.yml`, shards of about 15 minutes) runs on `main`,
nightly and on pull requests labelled `ci:full-platform`. Ordinary pull requests otherwise never ran
Windows, so Windows-only breakage in Create (real Git, worktrees, file locks, path separators)
surfaced only after merge. The `windows smoke` check (`windows-smoke.yml`) closes that gap with a
small slice: it runs only the tests listed in `tools/ci-windows-smoke-tests.json` (the tests that
failed on `main` after the Create merge), with one worker, no file parallelism and a 120 s test
timeout, in a job limited to 10 minutes. Expected duration is 5 to 7 minutes including install and
build; the tests themselves take about 1 to 2 minutes when green.

- It runs on pull requests only when files that affect Create, its journal or Git/worktree handling
  change (engine `specs`, `git`, `version-control`, `project`, the commit changes read of
  `workflow/checkout-git`, Runtime `features/specs`, `features/operations`, `server`, contracts
  `specs`/`operations`, the semantic index file store
  and writer lock in `ai-semantic-search`, the smoke tests and tooling, the workflow). UI-only and
  unrelated changes do not start a Windows runner.
- It does not run on push or nightly (the full suite does) and is not a required check. It can be
  started manually through **Actions → Windows smoke → Run workflow**.
- A failure lists every failing test name in the log and the job summary. A listed test whose title
  no longer exists fails the run instead of silently shrinking the slice.

Add a test by appending its exact `it(...)` title to an entry in `tools/ci-windows-smoke-tests.json`
(or a new entry with `package`, `dir`, `file`, `tests`), and add its source path to the workflow
`paths` if it is not covered. Keep the list small; broad coverage belongs to the full suite. Check
the path filter with `node tools/ci-windows-smoke-paths.mjs` (built-in cases: an engine Create
journal change triggers, a UI-only change does not) or pass files to see their result.

Run the same command locally on Windows:

```bash
pnpm exec turbo run build --filter=@nevo/specflow-runtime^...
node tools/ci-windows-smoke.mjs        # add --list to audit the list only
```

## Platform gating of the real-Git, process and filesystem tests

Pull requests run the tests on Linux only. `engine-filesystem.yml` runs the full Engine suite on
Ubuntu and macOS, the eight Windows shards (two hot, six rest) (`tools/ci-engine-hot-shard.mjs`,
`tools/ci-engine-rest-shard.mjs`), the Engine unit tests next to the sources, and the Runtime and
CLI suites on Windows, on `main`, nightly and with the `ci:full-platform` label. A test that was
only verified on Linux therefore breaks `main`: every platform-dependent test is gated explicitly.

The rest shards run `describe.concurrent` scenarios one after another (`--maxConcurrency=1`): several
real-Git scenarios at once starve a Windows runner until a Git read passes its 10 s limit.

On Unix, the jobs use an OS × suite matrix: Ubuntu/macOS × Engine/Runtime/CLI. Each suite runs
independently and builds its required workspace dependencies, so a slow suite does not serialize
the other two. The existing commands and platform gates are unchanged.

**One helper.** `packages/specflow-engine/test/support/platform.ts` is the only place that reads
the platform for gating (`packages/specflow/test/support/platform.ts` repeats the two constants the
CLI needs). Tests write `describe.skipIf(!onLinux)` or `it.skipIf(!symlinksAvailable)` and do not
read `process.platform` to decide whether to run. A test that must adapt its input to a platform
(a shorter path on Windows) may use `onWindows`.

| Export                                    | Meaning                                                                                                     |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `onLinux`                                 | `/proc`, a reliable dead-process proof and the SIGKILL contract: every test that kills a process on purpose |
| `onPosix`                                 | process groups, signals, mode bits, `O_NOFOLLOW`: not Windows (macOS included)                              |
| `onWindows`                               | adapt an input to Windows (never to skip a check that Windows can run)                                      |
| `hardLinksAvailable`, `symlinksAvailable` | the temporary directory accepted the link (Windows needs a privilege or Developer Mode)                     |
| `realGitAvailable`                        | a `git` executable answers `--version`                                                                      |
| `useSlowGitTestTimeouts()`                | 240 s (`SLOW_GIT_TEST_TIMEOUT_MS`) per test and hook of a file whose tests take seconds on Linux            |

The helper has a unit test (`test/support/platform.test.ts`) with injected platforms and capability
probes.

**Matrix of the document write, queue and commit tests.** Engine integration tests live in `test/documents`, `test/create`, `test/manual-commit`, `test/definitions`, `test/lifecycle` and `test/git` (shared helpers in `test/support`), and in the root of `test/` for cross-cutting suites. The Linux, macOS and Windows columns
say where a test runs on `main`. The gate is what keeps a test off a platform; a test without a gate
must pass on all three.

| Class                                                 | Runs on               | Gate                                      | Files (Engine `test/` unless a path is given)                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------- | --------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Pure (codecs, planners, state tables, injected seams) | Linux, macOS, Windows | none                                      | contracts `src/**`; Engine `src/specs/documents/**`, `src/specs/definitions/**`, `src/definitions/**`, `src/project/**`; Runtime `src/**`; CLI `documents-command`, `exit-codes`, `startup-hint`                                                                                                                                                                                                                                                 |
| Windows rules with an injected platform               | Linux, macOS, Windows | none (the platform is a parameter)        | `src/specs/documents/write/path-bound.test.ts`, `src/project/fs/windows-safe-fs.test.ts`, `src/specs/documents/write/executor-identity.test.ts`, `git-process-termination`, `file-effects.test.ts` (permission bits)                                                                                                                                                                                                                             |
| Real filesystem, no Git                               | Linux, macOS, Windows | none                                      | `definitions-filesystem`, `definitions-inspect`, `definition-text-presence`, `document-index`, `document-reader-memo`, `document-reader-tree`                                                                                                                                                                                                                                                                                                    |
| Real Git, in process                                  | Linux, macOS, Windows | none                                      | `document-writer`, `document-writer-faults`, `document-write-claims`, `document-queue`, `document-queue-failures`, `document-queue-held`, `document-queue-faults`, `document-queue-store`, `document-close-flush`, `document-create-templates`, `document-commit-reads`, `document-scheduler` (timers), `document-change-commit-policy`, `document-state-machine`; Runtime `test/documents/**`, `test/specs/documents-read`; CLI `documents-cli` |
| Real Git, POSIX only                                  | Linux, macOS          | `onPosix`                                 | `document-change-commit` (hung filter), `document-change-commit-limits`, `document-write-admission` (save budget), `document-writer-races` (mode bits), `document-reader-hostile-fs` (two tests), `file-effects.test.ts` (mode)                                                                                                                                                                                                                  |
| Needs links                                           | where the link works  | `symlinksAvailable`, `hardLinksAvailable` | `document-reader-hostile-fs`, `document-queue-store`, `create-archetype`, `document-writer-races` (hard links), `file-effects.test.ts`                                                                                                                                                                                                                                                                                                           |
| Real process kill, `/proc`, independent processes     | Linux                 | `onLinux`                                 | `document-writer-crash`, `document-queue-crash`, `document-scheduler` (crash block), `document-crash-cutpoints`, `document-contention`, `document-open` (`O_NOFOLLOW`, descriptors); CLI `documents-cli-sigkill`                                                                                                                                                                                                                                 |

The worker fixtures under `test/fixtures/` are tests that do nothing unless the parent test sets
their environment variable; they sit in the rest shards with a weight of 1.

**Windows shards.** The two shard scripts fail closed: the hot shard on a declaration of
`git-integration-proof.test.ts` it cannot parse, the rest shards by partitioning every `*.test.ts`
under `packages/specflow-engine/test` (a new file is placed automatically with a weight of 60 s unless
`known` names it). `node tools/ci-engine-shard-audit.mjs` runs every `--list` of the matrix in
`engine-filesystem.yml` and fails when a file is in no shard or in two, a shard is empty, or the hot
cases are not covered once; the `plan tests` job runs it on every pull request. The shards pass
`--testTimeout=120000` (Linux seconds are minutes on a Windows runner); a test that needs more sets
its own timeout, and a file of real-Git tests that take seconds on Linux calls
`useSlowGitTestTimeouts()` (tests and hooks, whose teardown removes the repositories). The rest
shards also pass `--hookTimeout=60000`, because a hook that removes the repositories of a whole file
can need more than the default 10 s.

**Windows assumptions of the document write path.** What the code assumes, and how it is checked
without a Windows runner in the pull request:

| Assumption                                                                                 | Where                                | Checked by                                                                                             |
| ------------------------------------------------------------------------------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Rename over a file another process has open fails transiently (`EPERM`, `EBUSY`, `EACCES`) | `renameWindowsSafe` in every write   | `windows-safe-fs.test.ts` (injected platform and errors); the Windows shards                           |
| A path, or its stage file, is at most 240 characters                                       | `assertPlanFitsWindows` at admission | `path-bound.test.ts` (injected `win32`, exact bound)                                                   |
| No mode bits: the executable bit is not carried                                            | `nodeDocumentFileOps.chmod`          | `file-effects.test.ts` (platform read at call time, stubbed)                                           |
| A directory cannot be flushed                                                              | `syncDirectoryWhenSupported`         | the Windows shards (real); the error codes are not injected                                            |
| No process groups: Git is stopped with `taskkill /T /F`                                    | `terminateGitProcessTree`            | `git-process-termination.test.ts` (injected seams); the hung filter runs on POSIX only                 |
| No `/proc`: an executor is never proven dead, only taken over on the operator's assertion  | `proveExecutorState`, takeover       | `executor-identity.test.ts` (injected `win32` table); scheduler takeover tests with a foreign platform |
| Case-insensitive volumes: `A.md` and `a.md` are one path                                   | `foldPathKey` in claims and barriers | `projection.test.ts`, `formation.test.ts`, `reservation-guard.test.ts` (folded keys)                   |
| CRLF: `core.autocrlf` must not change what is hashed                                       | document commit port                 | `document-change-commit.test.ts` (same attributes as a hand `git add`); fixtures set `autocrlf=false`  |
| Symbolic links need a privilege                                                            | writer, reader                       | the link probes above; the hostile-filesystem tests skip                                               |
| Temporary and project paths may be 8.3 short names                                         | project resolution                   | fixtures resolve `realpath`; not verified on a runner with short names                                 |
| Another process holds the control lock: `EPERM` instead of `EEXIST` on the lock file       | `withProjectControlLock`             | not verified: the branch reads `process.platform` directly and has no injected test                    |

The Windows smoke list covers one save, queue and commit path through the Engine and through the
CLI (`document-queue.test.ts`, `documents-cli.test.ts`).

## CodeQL

CodeQL uses no-build JavaScript/TypeScript analysis. The stable check name is `codeql`.
Pull-request-triggered analysis uploads SARIF through GitHub's supported pull-request path for
same-repository, fork and Dependabot pull requests; the workflow does not use
`pull_request_target`. Protected `main` also requires native CodeQL code-scanning results and
blocks generic errors or security alerts at high severity or above. Release lines keep the stable
`codeql` status gate without the native code-scanning rule so their branch-creating push remains
possible.

## Visual regression with Chromatic

The `chromatic` workflow publishes the single shared Storybook owned by `tools/storybook/`. It
uses the version-pinned workspace CLI through `pnpm chromatic` and reads its credential only from
the `CHROMATIC_PROJECT_TOKEN` repository Actions secret. The secret value comes from the Chromatic
project's **Manage → Configure** page and must never be committed or added to a repository-local
environment file.

Pull requests do not publish Storybook automatically. Run **Actions → Chromatic → Run workflow**
for the PR branch when visual review is useful. Pushes to `main` always publish automatically so
the shared baseline stays current. Repeated manual runs on the same branch cancel the older run.

Visual snapshots are opt-in through the Storybook `visual` profile. Capture/tooling stories do not
consume snapshots. Chromatic runs with TurboSnap, so ordinary source changes re-test only visual
stories reachable from the changed dependency graph. Changes to shared UI/Product CSS, Storybook
configuration, or `pnpm-lock.yaml` deliberately disable the optimization and re-test every visual
baseline.

The workflow skips cleanly when the secret is unavailable. `chromatic` remains informational and
is not a protected-branch required check.

## Required checks

Protected `main` and `release/v*` use these stable required checks:

```text
pr-title
quality
dependency review
verify tests
build
product smoke
codeql
```

`pr-title` and `dependency review` are pull-request checks. The release tool separately verifies
the release-branch HEAD checks that exist on protected-branch pushes:

```text
quality
verify tests
build
product smoke
codeql
```

Repository policy is declared in `tools/github/repository-policy.json`.

## Cache invalidation

Turbo already hashes `pnpm-lock.yaml` and the root `package.json`. In addition,
`turbo.json#globalDependencies` contains all repository-wide package-build inputs:

- `tsconfig.base.json`;
- `tsconfig.package-neutral.json`;
- `tsconfig.package-node.json`;
- `tools/build-package.mjs`.

Changing any of those intentionally invalidates package build/test/typecheck caches. Prettier and
EditorConfig affect repository-wide checks outside Turbo and are not global package-task inputs.
ESLint configuration is an explicit input of the `lint` task only (`eslint.base.mjs`,
`tools/eslint/*.mjs` and each package's own `eslint.config.mjs`).

## Local reproduction

```bash
pnpm check
pnpm check:quality
pnpm lint
pnpm turbo run lint --filter=...[origin/main]
pnpm --filter @nevo/specflow-ui lint
pnpm exec turbo run build test typecheck --affected --dry
pnpm --filter @nevo/specflow test:packaged
pnpm api:openapi --check
```
