# Authoring operation cost — PR #275

Measured on 2026-12-05, Linux 5.15.146.1 (Docker/WSL2), Node 24.22.1, six CPUs,
10 GiB container limit, native container filesystem. The Engine code after the fix is
`7fbedc70e`; the comparison restores only `reservation.ts` from `958a4992c` in the same
profiling checkout. Both versions use the same instrumentation and fixture construction.
These measurements predate the common verification improvements in #277; they remain historical
evidence for #250 and must be remeasured on an integrated revision before claiming current costs.
The checked-in [samples](results.csv) contain all 96 acknowledgement/flush measurements.

## Method and limits

Each fixture has 101 registered Markdown documents (overview plus 100 notes), with an 8 KiB
or 8 MiB target. Three explicit Ready/Draft cycles run in each of Git disabled, manual and
automatic modes. Legacy fixtures start undeclared, so the first Ready establishes the declaration;
subsequent transitions exercise Draft → Ready and Ready → Draft. Preparatory tree reads and
fixture construction are outside the measured operation. The existing observation memo and Git
preflight memo are neither reset nor replaced; ranges therefore include ordinary warm hits.
No authoring cache was added.

The measurement calls the same `applyDocumentChange` Engine entry point used by the Runtime.
Native filesystem, crypto and Git still execute. Read-only wrappers count `FileHandle.read` bytes
and first nonempty reads per opened handle; directory enumerations count `readdir` calls by path.
Crypto instrumentation counts bytes supplied to `createHash.update`, including metadata/journal
hashes. The existing `control-lock` and `git-process` diagnostic channels measure **all** control
sections and Git launches during the call. Lock time below is the sum of held sections, excluding
waiting; samples also retain the largest individual section and section count.

This is an instrumented local Engine measurement, not an HTTP/browser latency SLA or a cold-disk
benchmark. Direct `readFile` metadata reads are not included in the streamed document-read counters;
Git's own internal blob reads/hashes are counted as Git processes, not Node document/hash bytes.
UI query refreshes are outside this Engine call. The actual-app recovery checks exercise the real
Runtime separately; they do not supply timing claims.

## Durable acknowledgement

Medians of three samples, milliseconds. `Ready` means the request selects Ready; `Draft` selects Draft.
The operation returns after the durable write/queue acknowledgement, before automatic Git commit.

| Git mode  | Target | Ready total | Draft total | Ready lock sum | Draft lock sum | Git processes |
| --------- | ------ | ----------: | ----------: | -------------: | -------------: | ------------- |
| Disabled  | 8 KiB  |       290.1 |       277.7 |          118.4 |           99.0 | 30            |
| Disabled  | 8 MiB  |       280.9 |       274.4 |           92.9 |           92.3 | 30            |
| Manual    | 8 KiB  |       256.1 |       254.0 |           88.3 |           83.1 | 26–27         |
| Manual    | 8 MiB  |       254.7 |       248.6 |           87.9 |           86.9 | 26–27         |
| Automatic | 8 KiB  |       198.6 |       173.8 |           67.8 |           68.6 | 20–25         |
| Automatic | 8 MiB  |       220.7 |       205.4 |           74.0 |           77.2 | 20–25         |

Disabled commit policy still performs Git-backed Project Home/checkout identity verification.
For example its 30 processes were ten `rev-parse --show-toplevel`, ten
`rev-parse --git-common-dir`, five `worktree list` and five `check-ignore` calls. They are
existing verification work, not commits or an authoring-specific Git command. Git mode rows
are separate fixtures and have different common admission paths; their times are not a claim
that enabling Git improves performance.

## Reads, scans and hashing

All acknowledgement samples enumerate the Specification directory **four times**: one admission
snapshot listing and existing writer stage cleanup/recovery listings. Other control/journal
folder enumerations are included separately in the CSV; they are not full Specification scans.

- An uncached 8 KiB operation opens/reads 102 document streams: 101 files in the shared admission
  snapshot plus the target's reservation check. It reads/hashes **17,275 document bytes**.
  Warm observation memo hits reduce that to one target stream / 8,192 bytes. Exactly **8,192 target
  bytes** are read under the lock in this fixture, within the existing 1 MiB hash-revision limit.
- An uncached 8 MiB operation opens/reads 103 streams: the target's 8 KiB classification prefix,
  a full admission hash, a full pre-reservation hash, and 100 other documents. It reads
  **16,786,299 document bytes**, of which 8,192 are a classification prefix rather than a hash input.
  Thus document hash input is **16,778,107 bytes**. Warm hits can reduce this to two full target
  streams / 16,777,216 bytes. **No target content bytes are read under the lock**.
- Total Node SHA-256 input, including registry/journal metadata, is about 101–110 kB for the
  small fixture and about 16.87 MB for the large fixture; exact per-sample values are in the CSV.
  Bounded manifest/journal hashing still occurs under the lock. The fix does not claim zero
  hashing or zero I/O throughout every control section.

The broad admission snapshot is inherited infrastructure, not an intrinsic requirement of changing
one author's declaration: the pure authoring plan needs the registry and target only. This change
retains that shared admission path and its existing truncation, revision and file-safety checks.
It does not introduce a separate admission service, cache, journal, queue or Git policy.
Consequently the operation remains O(number of observed files + target bytes), rather than a
constant-cost in-memory metadata toggle. The remaining duplicate large-target hashing and broad
snapshot are visible costs, not claimed optimizations or hidden by the measurements.

## Reservation fix and guarantees

Before the fix, the 8 MiB target was streamed and hashed in full under the Project Home lock.
Afterwards its full comparison occurs **outside** that lock, with a read budget of the planned
byte count plus one (growth cannot extend the loop indefinitely). The verified observation's
device, inode, size, mtime and ctime must still match under the lock. Replacement, disappearance,
changed bytes and changed ctime with an unchanged mtime are covered by regression tests.
Small hash revisions also have an integration case for a same-size rewrite with restored mtime.

Small SHA-256 revisions retain an exact content comparison under the lock, bounded by the existing
**1 MiB + one overflow byte** budget, so coarse filesystem timestamps cannot silently weaken their
hash precondition. Larger files already have stat-signature client revisions; the pre-lock hash
and under-lock identity/time check retain that contract. Registry CAS, authoring generation,
claims, exact operation replay, journal durability and registry-only commit paths remain intact.
External filesystem writes are not made atomic with this operation; neither implementation
provides such a guarantee.

For the 8 MiB target, median lock sums before → after were:

| Git mode  |           Ready |           Draft |
| --------- | --------------: | --------------: |
| Disabled  | 103.7 → 92.9 ms | 107.2 → 92.3 ms |
| Manual    |  93.8 → 87.9 ms |  95.9 → 86.9 ms |
| Automatic |  76.8 → 74.0 ms |  80.3 → 77.2 ms |

Total latency changes are small and noisy (automatic Ready was 218.8 → 220.7 ms).
The useful guarantee is the bounded document work under the shared lock, not a general speedup.

## Automatic commit and UI refresh

Automatic flush is measured separately, deliberately awaited rather than assumed to be included
in the acknowledgement. It takes about **518–521 ms** for the Ready samples, starts **63 Git
processes**, holds control sections for about **122 ms** in total, and reads **zero document
content bytes** through the Node document reader. It commits only `specification.yaml`.
The Git queue, preflight, path facts, claims and Git-backed identity checks are inherited from the
existing writer/commit infrastructure. Manual/disabled modes have no automatic flush in this run.

On confirmation the existing UI invalidation covers `['specifications', specId]`, so mounted
workspace/tree/detail queries can refetch. This broad refresh predates authoring; the new control
uses the same tree query key and React Query shares/coalesces it with the explorer. No new polling
or independently persisted status read model is introduced. Refetch cost is additional to the
Engine table above.

## Compatibility

The pre-feature parser at `87eed2d5` accepts document keys `id`, `path`, `type`, `baselineRevision`
and rejects unknown document keys. A newly written `authoring` record is therefore unreadable by
that older Engine (`SPEC_SOURCE_INVALID`). This also affects ordinary Specification/document
creation, which assigns Draft automatically; it is not limited to using the dropdown. Reading a
legacy manifest does not migrate or rewrite it. Engine, Runtime and CLI must be deployed together;
rolling back after new writes needs an explicit owner decision. No migration or compatibility
subsystem is implemented. The owner accepted this breaking change on 2026-12-05, with coordinated Engine/Runtime/CLI updates
and the rollback limitation documented here.

## Reproduction

Run on Linux after installing dependencies and building prerequisites:

```sh
pnpm turbo run build --filter=@nevo/specflow-engine^...
pnpm --filter @nevo/specflow-engine exec vitest run test/documents/document-authoring.test.ts src/specs/documents/write/authoring-observation.test.ts
NEVO_AUTHORING_COST_STDOUT=1 pnpm --filter @nevo/specflow-engine exec vitest run --config ../../tools/benchmarks/document-authoring/vitest.config.mjs
```

The runner writes full path-grouped JSON to `/tmp/authoring-cost.json`. Override
`NEVO_AUTHORING_COST_OUTPUT` with a regular file path; `NEVO_AUTHORING_COST_STDOUT=1` also emits it
to the test log. To reproduce the comparison, restore just `reservation.ts` from `958a4992c` in a
throwaway checkout and repeat the same runner. Do not run that replacement in a working checkout
containing changes to preserve.
