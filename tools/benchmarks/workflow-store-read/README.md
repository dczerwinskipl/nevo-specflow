# Workflow store read profile (#436, #333)

This profile shows where one `workflow.store.read(specId)` spends its time, and how the reads from
#333 that are built on it (projections, a Session's `stepAttempts`, opening the workflow) add to
that. The profile came first, with production code unchanged; the two changes it led to and the
measurements before and after them are in [Changes](#changes-436-333).

## Method

[`workflow-store-read-profile.test.ts`](../../../packages/specflow-engine/test/workflow-store-read-profile.test.ts)
(opt-in, `SPECFLOW_STORE_READ_PROFILE=1`) runs on the real Engine and real Git. The fixture setup:

- Three real agent attempts settle, one per Task, as in the provenance benchmark. They supply the
  texts of `task.yaml`, `task.md` and `.execution/tasks/<id>.yaml`.
- For each shape, the test rewrites the Specification's Task files from those texts: `T` Tasks
  with `k` ended agent attempts each. The last attempt is the real settled one and the earlier
  ones are `interrupted`. Every read checks the shape: no issues, `T` manifests, and `T` runs
  when `k > 0`.

Shapes:

| Series | What changes                         | Values                   |
| ------ | ------------------------------------ | ------------------------ |
| A      | Tasks, 1 attempt each                | 10, 30, 60, 120 attempts |
| B      | attempts per Task, 10 Tasks          | 3, 6, 12 (30–120 total)  |
| C      | Tasks without runs                   | 10, 50, 100              |
| D      | Specifications in the checkout (A60) | 21, 51                   |

Each read is measured in three ways:

- **outside a request** (named **production** in the tables of `e274eea31` and `f0ad745f3`):
  `openWorkflow(engine).store.read`, called outside any request scope. This is how
  `isAttemptCommitOf` called it before the [changes](#changes-436-333).
- **read request**: the same call inside `runReadRequest`. Discovery then verifies from disk
  only, the way the history, Session and projection reads already do.
- **store only**: `createFilesystemWorkflowStore` with the Specification directory given, so
  there is no discovery.

Each way gets a first read straight after the rewrite, then 2 warm-up reads, then the median and
p95 of 20 reads. The probe in
[`test/support/store-read-probe.ts`](../../../packages/specflow-engine/test/support/store-read-probe.ts)
does the following without touching production code:

- It patches `node:fs`, `node:fs/promises`, `FileHandle` and `child_process.spawn`, then calls
  `syncBuiltinESMExports`.
- It records fs calls by kind, phase and path, the bytes read, and Git processes with their wall
  time.
- `vi.mock` wrappers time `yaml.parse`, typebox `Value.Check`, `sha256Hex`, the record parsers,
  `validateExecutionState`, the discovery steps, `loadDefinitions` and `store.read`.
- Times marked "self" leave out nested wrapped calls.
- An `AsyncLocalStorage` phase separates work done in discovery from the store's own work.

For A60 the test also runs:

- a sampled CPU profile (`node:inspector`, 100 µs) for each way;
- the cold-process read: 3 fresh `node` processes on the built `dist`, 6 reads each, outside a
  request only, because the bundle does not export `runReadRequest` or the filesystem store.

For the A shapes, the test also runs the #333 reads (median of 10), as the Runtime makes them:

- `inspectActionsForRead(await openWorkflow(engine), subject)` for the Specification and the
  Task `t000` (the workflow feature's port);
- a Session's `stepAttempts`: `openAgentAttempts`, then `readAgentSessionAttempts` over its
  workflow and journal store with the limit of 50
  ([`feature.ts`](../../../packages/specflow-runtime/src/features/agent-execution/feature.ts)).
  Before the [changes](#changes-436-333) the Runtime opened the workflow a second time with
  `openWorkflow`, and the test did the same;
- the Changes viewer's provenance check: `isAttemptCommitOf` with opened attempt operations, for
  a commit no attempt made, so it looks up the journal of every attempt (the synthetic attempts
  have none).

```sh
cd packages/specflow-engine
SPECFLOW_STORE_READ_PROFILE=1 pnpm exec vitest run test/workflow-store-read-profile.test.ts --silent=false
# SPECFLOW_STORE_READ_PROFILE_ONLY=A,D  only these series
# SPECFLOW_STORE_READ_PROFILE_OUT=<file.json>  raw numbers
# a current dist (pnpm turbo run build --filter=@nevo/specflow-engine) enables the cold-process part
```

It takes about 25 minutes on Windows (series D creates 49 Specifications) and about 10 minutes on
Linux.

## Machines

| Host    | Details                                                                                                                                                        |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows | Windows 11 Pro (build 26300), AMD Ryzen 7 7800X3D (16 logical CPUs), 64 GB, NVMe SSD, Node 24.20.0, Git 2.44.0.windows.1                                       |
| Linux   | `tools/dev/linux-test.sh` (Docker `node:24-bookworm` on WSL2 5.15, same host, 6 CPUs, 10 GB, repository cloned inside the container), Node 24.22.1, Git 2.39.5 |

Commits:

- Full run on both hosts: `e274eea31` (base `main` `d52027b85` plus the benchmark).
- Series A with the #333 reads on both hosts: `f0ad745f3`.

The Windows host was shared with other agent sessions (eslint and test runs, 30–35 % CPU load),
so Windows timings vary by up to 2× between runs and shapes. Call counts and Git process counts
do not vary. The Linux numbers are steadier and are the ones to compare shapes by.

## Results

### Where the 1.25 s go (A60, Windows, `e274eea31`)

| Part                                       |          production | read request |   store only |
| ------------------------------------------ | ------------------: | -----------: | -----------: |
| Whole read, median (p95)                   |    1 058 (1 567) ms | 140 (179) ms | 129 (217) ms |
| Specification discovery                    |              942 ms |       6.7 ms |            — |
| — of which Git processes                   | 4 processes, 913 ms |            0 |            — |
| — fs calls in discovery                    |                  45 |           37 |            — |
| Store's own fs calls                       |                 875 |          875 |          875 |
| Store's own fs wait (summed)               |              123 ms |        88 ms |        98 ms |
| YAML parse (self)                          |             29.9 ms |      30.0 ms |      30.6 ms |
| Schema check, typebox `Value.Check` (self) |              9.1 ms |       7.5 ms |       7.7 ms |
| sha256 revisions                           |              0.9 ms |       0.7 ms |       0.7 ms |
| `validateExecutionState`                   |              0.1 ms |       0.1 ms |       0.1 ms |
| Bytes read                                 |            96.3 KiB |     96.3 KiB |     92.3 KiB |

The production way runs four Git processes per read: `rev-parse --show-toplevel`,
`rev-parse --git-common-dir`, `worktree list --porcelain -z` and `check-ignore`. On this host they
take 0.9–1.2 s per read in every shape. That is 85–90 % of the read, and it does not depend on
the Tasks or attempts. Spawning is also synchronous main-thread CPU: `spawn` has 8 ms self time
per process in the CPU profile. On Linux the same four processes take 2.4 ms in total.

The store's own work at 60 Tasks is about 100–130 ms. It is the same in all three ways, and
Linux agrees (106 ms store only):

- fs calls: about 55–60 % (Linux: 61.5 of 106 ms);
- YAML parsing: about 28 %;
- schema checks: about 8 %;
- hashing, validation and building the snapshot: under 2 %.

By fs call kind, one read at 60 Tasks makes, in the store:

- lstat 253, realpath 132, readdir 2;
- open 122, `FileHandle.stat` 122, `FileHandle.read` 244 (two per file: the second one only sees
  the end of the file).

Within one read, the same path is used again 130 times:

- `realpath` of the Specification directory, 65×;
- `lstat` of `tasks/`, 62×.

Discovery adds the registry (2×), the Project Home marker (3–4×) and the Git instance sentinel
(3×).

### Scaling (Linux, median ms)

Series A from `f0ad745f3`; B, C and D from `e274eea31`.

| Series | Tasks | Attempts | Specs | production | read request | store only | store fs calls | store fs ms | YAML ms | schema ms |
| ------ | ----: | -------: | ----: | ---------: | -----------: | ---------: | -------------: | ----------: | ------: | --------: |
| A      |    10 |       10 |     2 |       36.9 |         28.5 |       22.5 |            175 |        12.7 |     5.4 |       1.7 |
| A      |    30 |       30 |     2 |       82.9 |         67.4 |       61.9 |            455 |        33.3 |    15.8 |       5.1 |
| A      |    60 |       60 |     2 |      130.9 |        134.1 |      106.4 |            875 |        61.5 |    29.6 |       8.5 |
| A      |   120 |      120 |     2 |      232.4 |        227.2 |      215.2 |          1 715 |       119.0 |    56.7 |      15.6 |
| B      |    10 |       30 |     2 |       43.6 |         30.8 |       27.2 |            175 |        12.2 |     9.6 |       2.7 |
| B      |    10 |       60 |     2 |       53.6 |         39.1 |       34.7 |            175 |        12.3 |    15.5 |       4.2 |
| B      |    10 |      120 |     2 |       66.5 |         55.1 |       46.8 |            175 |        12.3 |    25.2 |       6.7 |
| C      |    10 |        0 |     2 |       27.8 |         17.0 |       12.4 |            125 |         8.6 |     2.3 |       0.7 |
| C      |    50 |        0 |     2 |       65.7 |         51.7 |       55.1 |            485 |        35.9 |    10.0 |       3.0 |
| C      |   100 |        0 |     2 |      136.2 |         96.8 |       89.7 |            935 |        61.1 |    14.9 |       4.5 |
| D      |    60 |       60 |    21 |      140.2 |        124.3 |      108.5 |            875 |        60.2 |    28.2 |       8.0 |
| D      |    60 |       60 |    51 |      177.4 |        172.6 |      106.3 |            875 |        59.4 |    27.8 |       8.3 |

- **Tasks** cost about 1.8 ms each on Linux. Each Task adds 14 fs calls (9 for its manifest: the
  folder checks, lstat, open, stat and two reads; 5 for its run record), plus two YAML parses and
  two schema checks.
- **Attempts** cost about 0.3 ms each on Linux, through the larger run records (B): the YAML and
  schema time grow, the fs calls do not.
- **Other Specifications in the checkout** add to discovery. It lists and parses every manifest:
  about 6 fs calls and one YAML parse per Specification. Discovery took 5 ms with 2
  Specifications, 19 ms with 21 and 47 ms with 51.

The same scaling on Windows (`e274eea31`, median ms):

| Series | Tasks | Attempts | Specs | production | read request | store only | Git ms | store fs calls |
| ------ | ----: | -------: | ----: | ---------: | -----------: | ---------: | -----: | -------------: |
| A      |    10 |       10 |     2 |      1 198 |          173 |         73 |  1 103 |            175 |
| A      |    30 |       30 |     2 |      1 032 |           72 |         72 |    962 |            455 |
| A      |    60 |       60 |     2 |      1 058 |          140 |        129 |    913 |            875 |
| A      |   120 |      120 |     2 |      1 462 |          245 |        377 |  1 128 |          1 715 |
| B      |    10 |       30 |     2 |        951 |           35 |         29 |    884 |            175 |
| B      |    10 |       60 |     2 |        970 |           90 |         59 |    931 |            175 |
| B      |    10 |      120 |     2 |      1 289 |          126 |         77 |  1 193 |            175 |
| C      |    10 |        0 |     2 |      1 198 |          101 |         34 |  1 126 |            125 |
| C      |    50 |        0 |     2 |      1 335 |           63 |         52 |  1 158 |            485 |
| C      |   100 |        0 |     2 |      1 071 |          121 |        100 |    947 |            935 |
| D      |    60 |       60 |    21 |      1 754 |          137 |        148 |  1 283 |            875 |
| D      |    60 |       60 |    51 |      3 159 |          463 |        449 |  2 353 |            875 |

The D51 row on Windows was slow in every way, store only included, even though the store's work
was the same. The host or the antivirus slowed down after the 49 Specifications were created, so
that row says nothing about the store.

### Cold and warm

- **First read after a rewrite** (the files were not read before) is within the noise of the warm
  median on Linux: 128.8 ms against 130.9 ms at A60. On Windows the first read varied from 0.5× to
  2× of the warm median.
- **Fresh process** (A60, production way, `dist`, 3 processes with 6 reads each):

| Host    | Import of the engine | `openSpecFlowEngine` + `openWorkflow` | First read | Reads 2–6  |
| ------- | -------------------: | ------------------------------------: | ---------: | ---------- |
| Windows |         322–1 345 ms |                             3.7–4.9 s |  1.4–1.7 s | 1.2–2.5 s  |
| Linux   |           199–230 ms |                            109–186 ms | 170–204 ms | 115–210 ms |

The first read in a fresh process is about 30 % slower than the later reads, because of JIT and
module state. Warm reads do not get cheaper over time: nothing is kept between reads, and in the
production way every read verifies with Git again.

### The #333 reads (median of 10, `f0ad745f3`)

Linux:

| Tasks | Read                     | Median | store.read calls / ms | `loadDefinitions` calls / ms | Git | fs calls |
| ----: | ------------------------ | -----: | --------------------: | ---------------------------: | --: | -------: |
|    10 | `openWorkflow`           |   51.3 |                 0 / 0 |                     1 / 53.6 |   0 |      493 |
|    10 | `openAgentAttempts`      |   47.1 |                 0 / 0 |                     1 / 48.8 |   0 |      493 |
|    10 | Specification projection |  110.6 |              1 / 29.3 |                     1 / 50.0 |   0 |      871 |
|    10 | Task projection          |  101.2 |              1 / 28.6 |                     1 / 48.1 |   0 |      844 |
|    10 | Session `stepAttempts`   |  128.2 |              1 / 28.0 |                     2 / 97.7 |   0 |    1 218 |
|    60 | Specification projection |  209.1 |             1 / 118.9 |                     1 / 51.0 |   0 |    1 571 |
|    60 | Task projection          |  199.7 |             1 / 120.0 |                     1 / 59.2 |   0 |    1 544 |
|    60 | Session `stepAttempts`   |  223.1 |             1 / 113.8 |                     2 / 98.3 |   0 |    1 998 |
|   120 | Specification projection |  308.4 |             1 / 228.9 |                     1 / 47.8 |   0 |    2 411 |
|   120 | Task projection          |  329.8 |             1 / 225.9 |                     1 / 58.0 |   0 |    2 384 |
|   120 | Session `stepAttempts`   |  341.7 |             1 / 256.1 |                     2 / 98.1 |   0 |    2 838 |

Windows (noisy host, see above):

| Tasks | Read                     | Median | store.read ms | `loadDefinitions` calls / ms | Git |
| ----: | ------------------------ | -----: | ------------: | ---------------------------: | --: |
|    10 | `openWorkflow`           |    254 |             — |                      1 / 263 |   0 |
|    10 | Specification projection |    332 |            72 |                      1 / 181 |   0 |
|    10 | Session `stepAttempts`   |    521 |            81 |                      2 / 416 |   0 |
|    60 | Specification projection |    699 |           442 |                      1 / 267 |   0 |
|    60 | Task projection          |    488 |           248 |                      1 / 159 |   0 |
|    60 | Session `stepAttempts`   |    447 |           203 |                      2 / 243 |   0 |
|   120 | Task projection          |    946 |           563 |                      1 / 196 |   0 |
|   120 | Session `stepAttempts`   |    540 |           365 |                      2 / 222 |   0 |

This answers the question of #333. All three reads run inside a read request, so they spawn no
Git process. Each of them:

- opens the workflow, which reads and parses the whole definitions catalogue again (493 fs calls,
  about 50 ms on Linux and 100–260 ms on Windows);
- then reads the whole execution state of the Specification once: every Task's manifest and run
  record, whatever subject was asked for.

The Session read opens the workflow twice, because `openAgentAttempts` opens a second one only to
get the journal store. So the cost of a read grows with the Task count through `store.read`, about
1.8 ms per Task on Linux, on top of a fixed 50 ms (100 ms for the Session read) for loading the
definitions. The fs operation counts of #333 (802 → 1 972 → 3 272 for 10 → 100 → 200 Tasks) fit
the same 493 + about 14 per Task.

## Hot spots

1. **Git verification on every `store.read` outside a request scope.** This is 85–90 % of the
   1.25 s on Windows and about 2 ms on Linux. The call chain:
   - [`filesystem-store.ts:298`](../../../packages/specflow-engine/src/workflow/state/filesystem-store.ts)
     `foldersOf`;
   - [`composition.ts:102`](../../../packages/specflow-engine/src/workflow/composition.ts)
     `specificationDirectory`, then `availableSpecification` (`:90`);
   - [`discovery.ts:287`](../../../packages/specflow-engine/src/specs/discovery.ts)
     `resolveSpecification`, then `discoverWithAdmission` (`:99`). With no scope around it,
     `runVerifiedMutation` opens a new Git-backed scope for each call.
   - [`application.ts:132`](../../../packages/specflow-engine/src/application.ts) `readRegistry`;
   - [`registry.ts:173`](../../../packages/specflow-engine/src/project/workspace/registry/registry.ts)
     `verifyWorkspaceRoot`;
   - [`membership.ts:53`](../../../packages/specflow-engine/src/project/workspace/membership.ts)
     `resolveProjectHome`;
   - [`home.ts:188`](../../../packages/specflow-engine/src/project/home/home.ts) `inspectCheckout`
     (`git-checkout.ts:19` `rev-parse --show-toplevel`, `home.ts:191` `rev-parse --git-common-dir`),
     `home.ts:203` `worktree list`, and `home.ts:286` `check-ignore`.

   Git processes cost about 240 ms each on this Windows host. Inside one scope, the memo makes
   discovery's second `readRegistry` free, but a new scope starts on every call. The caller on the
   Changes viewer path is
   [`commit-changes/index.ts:57`](../../../packages/specflow-engine/src/workflow/checkout-git/commit-changes/index.ts):
   `openAttemptCommit` resolves the Specification with `resolveSpecificationForRead`, then calls
   `isAttemptCommitOf` without a read request. The history, Session, scope and projection reads all
   use `runReadRequest`.

2. **Folder checks repeated for every record file.**
   [`record-files.ts:53`](../../../packages/specflow-engine/src/workflow/state/record-files.ts)
   `inspectFolder` runs for every `readRecordFiles` call (`:217`), so once per manifest
   ([`filesystem-store.ts:467`](../../../packages/specflow-engine/src/workflow/state/filesystem-store.ts)).
   Each time it lstats every segment from the root (`tasks/`, then `tasks/<id>`) and realpaths the
   folder and the Specification root again. Then `readCheckedFile` (`record-files.ts:229`) does
   lstat, open, fstat and reads. `readAt`
   ([`verified-file.ts:329`](../../../packages/specflow-engine/src/specs/document-rules/verified-file.ts))
   allocates and zero-fills `maxBytes + 1` = 256 KiB for every file (about 30 MiB per read at 60
   Tasks) and needs a second `read` to see the end of the file. These fs calls are 55–60 % of the
   store's own time.
3. **YAML parsing.**
   [`codec.ts:233`](../../../packages/specflow-engine/src/workflow/state/codec.ts) and
   [`tasks/resource/codec.ts:42`](../../../packages/specflow-engine/src/tasks/resource/codec.ts)
   use `yaml.parse`, which composes a full `Document` before `toJS`. A record takes about 0.25 ms:
   30 ms at 60 Tasks, about 28 % of the store's time.
4. **Opening the workflow per request.**
   [`composition.ts:321`](../../../packages/specflow-engine/src/workflow/composition.ts)
   `loadExecutionCatalogue` runs through `openWorkflow` (`:342`): 493 fs calls and a parse of every
   definition, about 50 ms on Linux. The Session read pays it twice
   ([`feature.ts:362`](../../../packages/specflow-runtime/src/features/agent-execution/feature.ts)
   calls `openWorkflow` and `openAgentAttempts`, and
   [`dependencies.ts:196`](../../../packages/specflow-engine/src/workflow/agent/dependencies.ts)
   opens a second workflow).
5. **Schema checks.** `decode`
   ([`codec.ts:218`](../../../packages/specflow-engine/src/workflow/state/codec.ts)) runs the
   interpreted `Value.Check` of typebox: 8.5 ms at 60 Tasks and 16 ms at 120.
6. **Discovery lists every Specification.**
   [`repository.ts:27`](../../../packages/specflow-engine/src/specs/repository.ts)
   `listWorkspaceSpecifications` makes about 6 fs calls and one YAML parse per Specification in the
   checkout. It costs 47 ms with 51 Specifications on Linux. Inside a read request it is listed once
   per request.

Building the snapshot, the sha256 revisions and `validateExecutionState` are negligible (under
2 ms at 120 Tasks). Within one `store.read` there is no nested `store.read`, and no record file is
read twice. The repeated work is the folder checks and the registry and marker reads.

## Proposal (ordered by value, written before the changes)

None of these is a cache unless it says so.

1. **Read the provenance snapshot inside a read request.** Wrap `isAttemptCommitOf` in
   `runReadRequest`, or the non-Git part of `openAttemptCommit` that runs it.
   - Gain: on Windows, the four Git processes go, so the provenance check drops from 1.1–1.7 s to
     about 0.15 s per patches batch at 60 attempts. On Linux it saves about 10 ms.
   - Risk: low in code. That read moves from Git-backed verification to the disk-only read
     model described in `request-verification-memo.ts`, which every other read path already uses.
     Authorization does not change. Because this is the verification trust model, **the owner
     should confirm it**.
   - The same check applies to any other `store.read` caller outside a request or mutation scope.
     Only the commit-changes path was found; other callers were not checked one by one.
2. **Open the workflow once per Session read.** Get the journal store without opening a second
   workflow: `filesystemAgentAttemptJournal(engine.context)`, or pass the opened workflow to
   `openAgentAttempts`.
   - Gain: one `loadDefinitions` less per Session read: about 50 ms on Linux and 100–250 ms on
     Windows, about 20–40 % of the Session read at 10–60 Tasks.
   - Risk: low.
3. **Check each folder once per store load.**
   - Changes:
     - verify the Specification root, `tasks/` and `.execution/tasks/` once per `load`;
     - for each Task folder, check only that folder;
     - size the read buffer from the opened file's `fstat` (still bounded by `maxBytes`) instead
       of 256 KiB per file.
   - This keeps values within one call only, so it is not a cache.
   - Gain: about 875 → about 600 fs calls at 60 Tasks (−30 %), about 15–20 ms on Linux and more on
     Windows, and about 30 MiB less allocation per read.
   - Risk: medium. The link and junction guards of `record-files.ts` must hold exactly as they do
     now; `filesystem-store.test.ts` covers them.
4. **Narrower read for callers that need only the runs.** The provenance check and the Session
   read use only the Specification and Task run records; projections need the manifests.
   - Gain: about half of the per-Task cost for those callers: no manifest reads, parses or folder
     checks.
   - Risk: a second read path. Its validation must not diverge from the full read (issues are
     computed from the whole state). This is a design decision.
5. **Compile the record schemas once.** Use typebox's compiled checks instead of `Value.Check`,
   with the same schemas.
   - Gain: most of the 8.5 ms at 60 Tasks (16 ms at 120).
   - Risk: low. The patterns and unicode regexps must behave the same.
6. **Bounded-concurrency reads in `load`.** The fs calls are awaited one at a time.
   - Gain: tens of ms on Windows and a few on Linux.
   - Risk: errors must keep their order (the first corrupt file named), and the store needs more
     code.
7. **YAML.** No cheap option without changing the stored format. Leave it as it is.
8. **Caches (each needs reliable invalidation and the owner's approval; not recommended before
   1–3):**
   - the definitions catalogue across requests (removes about 50 ms per open; it must be
     invalidated on every definition edit and on `rememberArchetypeModel`);
   - the store snapshot keyed by file identity and size (must catch branch switches, hand edits
     and pending journals);
   - the discovery listing across requests.

1 and 2 fix the Changes viewer case and the fixed cost of #333. 3–5 lower how much #333 grows per
Task.

## Changes (#436, #333)

The owner took items 1 and 2 of the proposal, as the removal of unnecessary operations, and
deferred the rest ([Deferred](#deferred)).

- **The provenance check is a read request.** `isAttemptCommitOf` runs its snapshot read inside
  `runReadRequest`, so its Specification lookup verifies the checkout from disk and starts no Git
  process, like the history, Session and projection reads. `openAttemptCommit` had already resolved
  the same Specification with `resolveSpecificationForRead` (from disk) in the same request, and
  the Git reads of the commit run in the checkout that lookup returned, so the Git-backed second
  lookup decided nothing the first had not. The checkout Git state (`readCheckoutGitState`, the
  same pattern: a disk lookup, then a snapshot read outside a request) is a read request too.
- **The Session read opens the workflow once.** The Runtime's `stepAttempts` reads with the
  workflow and journal store of one `openAgentAttempts`, instead of `openWorkflow` plus a second
  open inside `openAgentAttempts`.

Measured with the same test before (`6b08f393f`, the benchmark with the provenance scenario on the
code before the changes) and after (`9b82c9dfb`), series A, median of 10 ms per read. The
Session scenario follows the Runtime's wiring of each commit (two workflow opens before, one after). Linux is
`tools/dev/linux-test.sh --image node:24-trixie` (Node 24.24.0) on the Windows host above. Both
hosts were shared with other runs (the Windows and Linux runs overlapped, and other agent sessions
used the machine), so the timings vary by up to 2× between runs; the Git process and fs call
counts do not vary and are the evidence. The projections were not changed: their rows show the
noise.

Linux:

| Tasks | Read                     | Median before → after | Git processes | fs calls      | `loadDefinitions` calls |
| ----: | ------------------------ | --------------------: | ------------: | ------------- | ----------------------: |
|    10 | Provenance check         |           43.1 → 36.1 |         4 → 0 | 240 → 232     |                   0 → 0 |
|    30 | Provenance check         |           80.7 → 62.7 |         4 → 0 | 560 → 552     |                   0 → 0 |
|    60 | Provenance check         |         173.9 → 119.1 |         4 → 0 | 1 040 → 1 032 |                   0 → 0 |
|   120 | Provenance check         |         353.6 → 255.4 |         4 → 0 | 2 000 → 1 992 |                   0 → 0 |
|    10 | Session `stepAttempts`   |          126.4 → 74.2 |         0 → 0 | 1 218 → 725   |                   2 → 1 |
|    60 | Session `stepAttempts`   |         258.6 → 164.2 |         0 → 0 | 1 998 → 1 505 |                   2 → 1 |
|   120 | Session `stepAttempts`   |         364.0 → 287.8 |         0 → 0 | 2 838 → 2 345 |                   2 → 1 |
|    10 | Specification projection |         105.0 → 107.8 |         0 → 0 | 871 → 871     |                   1 → 1 |
|    60 | Specification projection |         371.0 → 193.4 |         0 → 0 | 1 571 → 1 571 |                   1 → 1 |
|   120 | Specification projection |         369.1 → 316.2 |         0 → 0 | 2 411 → 2 411 |                   1 → 1 |
|    10 | Task projection          |          105.3 → 96.0 |         0 → 0 | 844 → 844     |                   1 → 1 |
|    60 | Task projection          |         267.9 → 194.7 |         0 → 0 | 1 544 → 1 544 |                   1 → 1 |
|   120 | Task projection          |         372.3 → 302.5 |         0 → 0 | 2 384 → 2 384 |                   1 → 1 |

Windows (the same counts as Linux in every row):

| Tasks | Read                     | Median before → after |
| ----: | ------------------------ | --------------------: |
|    10 | Provenance check         |       1 670.3 → 194.5 |
|    30 | Provenance check         |        1 533.6 → 81.2 |
|    60 | Provenance check         |       1 607.1 → 194.4 |
|   120 | Provenance check         |       1 821.4 → 706.5 |
|    10 | Session `stepAttempts`   |         265.9 → 381.3 |
|    60 | Session `stepAttempts`   |         532.6 → 443.9 |
|   120 | Session `stepAttempts`   |         988.8 → 933.7 |
|    10 | Specification projection |         338.2 → 146.3 |
|    60 | Specification projection |         287.7 → 307.0 |
|   120 | Specification projection |         427.8 → 956.0 |
|    10 | Task projection          |         149.7 → 331.2 |
|    60 | Task projection          |         828.1 → 595.0 |
|   120 | Task projection          |         650.9 → 901.9 |

The Windows "after" run was the noisier one: its store-only read at 120 Tasks, which no change
touches, took 1 008 ms against 371 ms before. On Windows each removed Git process saves about
0.3–0.5 s, and each removed `loadDefinitions` 80–300 ms.

The provenance benchmark of #434 (`SPECFLOW_COMMIT_CHANGES_BENCH=1`, 60 settled attempts, Linux,
median of 10) before → after: newest commit, provenance 218.5 → 168.4 ms and a patches batch of 15
files 347.8 → 230.6 ms; oldest commit 139.9 → 119.3 ms and 219.9 → 166.5 ms. Its "snapshot" part
calls `store.read` directly, outside a request, so it is not a measurement of the change.

### Deferred

- Folder checks once per read (proposal item 3): not needed at current scale.
- A runs-only read for the provenance check and the Session read (item 4): not needed at current
  scale.
- Compiled typebox schemas (item 5): not needed at current scale.
- Bounded-concurrency reads in the store's `load` (item 6): not needed at current scale.
- Another YAML parser or format (item 7): not needed at current scale.
- Caches of the definitions catalogue, the store snapshot or the discovery listing (item 8): not
  needed at current scale.

### Remaining linear cost

After the changes, every read of #333 costs one `loadDefinitions` (493 fs calls, about 50 ms on
Linux) plus one `store.read`, which grows linearly:

- about 1.8 ms and 14 fs calls per Task on Linux (9 for its manifest, 5 for its run record, plus
  two YAML parses and two schema checks);
- about 0.3 ms per agent attempt, through the larger run records (YAML and schema time; the fs
  calls do not grow).

The scaling tables in [Results](#scaling-linux-median-ms) hold for the store read itself; the
Session read now has the same fixed cost as the projections. The provenance check also looks up
each attempt's journal (one fs lookup per attempt here, 56–83 ms for 60 real journals in the #434
benchmark).

## Not measured

- The Runtime over HTTP. All reads were measured on the Engine API.
- Journal reads in the Session read: the synthetic attempts have no journals. Journal reads were
  measured in the provenance benchmark: 56–83 ms for 60.
- 200 Tasks (the engine limit); the largest shape was 120.
- Several linked worktrees. More worktree roots mean more marker checks, and `worktree list` grows.
- A quiet Windows host, and the antivirus effect on its own.
- Linux was measured in Docker on WSL2 on the same machine, not on a native Linux host. macOS was
  not measured.
- The cold-process read for the read-request and store-only ways (not exported from the `dist`
  bundle).
